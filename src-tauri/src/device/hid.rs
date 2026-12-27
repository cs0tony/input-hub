//! The single owner of hidapi's process-wide state.
//!
//! The library initializes itself once, on the thread that first creates a
//! `HidApi`, and binds its macOS IOHIDManager to that thread's run loop. When
//! that thread exits the run loop is destroyed and the next device matched
//! crashes the process. So the owner is one thread for the whole process,
//! started on first use and never stopped. It alone touches the manager and
//! the error string shared by enumeration and failed opens; everything else
//! goes through `devices`, `open` or `run`, which queue a job and wait.
//!
//! Jobs run one at a time and nothing times out. A job must not take an
//! application lock (`Plugins`, `DeviceState`, ...) or wait on the owner
//! again: callers such as `connect` hold the `Plugins` mutex while they wait,
//! so either would hang every HID command. A job that panics ends the owner
//! for the rest of the process; later calls then fail with an error.
//!
//! A handle from `open` belongs to its caller. Reads and writes use only that
//! device's own state (on macOS a per-device read thread), so a session keeps
//! its I/O where it is today.
use hidapi::{DeviceInfo, HidApi, HidDevice};
use std::{
    cell::Cell,
    ffi::CStr,
    sync::{
        mpsc::{self, Sender},
        OnceLock,
    },
    thread,
};

// What every caller gets once the owner thread is gone, for example after a
// job panicked.
const GONE: &str = "HID owner thread has exited";
// What a job gets for waiting on the queue it is being served from.
const REENTRANT: &str = "HidContext::run called from inside a job";

thread_local! {
    // Set while the owner thread runs a job.
    static ON_OWNER: Cell<bool> = const { Cell::new(false) };
}

// A job receives the API, or the error that prevented its creation.
type Job = Box<dyn FnOnce(Result<&mut HidApi, &str>) + Send>;

// The owner thread's queue, one per process. The thread lives as long as the
// sender is held here, which is until the process ends.
static OWNER: OnceLock<Sender<Job>> = OnceLock::new();

// Sends hidapi work to the process-wide owner thread.
pub struct HidContext {
    jobs: Sender<Job>,
}

impl HidContext {
    // Hands out a handle on the owner thread, starting it on first use. The
    // API itself is created there, never here.
    pub fn start() -> Self {
        Self {
            jobs: owner().clone(),
        }
    }

    // An owned snapshot of the devices present right now.
    pub fn devices(&self) -> Result<Vec<DeviceInfo>, String> {
        self.run(|api| {
            api.refresh_devices()?;
            Ok(api.device_list().cloned().collect())
        })
    }

    // Opens one interface. The handle is handed back to the caller for good.
    pub fn open(&self, path: &CStr) -> Result<HidDevice, String> {
        let path = path.to_owned();
        self.run(move |api| api.open_path(&path))
    }

    // Runs any other hidapi call on the owner thread and blocks until it has
    // returned. Callers are blocking tasks, as before. Jobs are pure hidapi
    // work: see the module docs before capturing anything else.
    pub fn run<T: Send + 'static>(
        &self,
        job: impl FnOnce(&mut HidApi) -> Result<T, hidapi::HidError> + Send + 'static,
    ) -> Result<T, String> {
        // A job is served from this very queue, so waiting here could never end.
        if ON_OWNER.with(Cell::get) {
            return Err(REENTRANT.to_owned());
        }
        let (reply, result) = mpsc::channel();
        self.jobs
            .send(Box::new(move |api| {
                let _ = reply.send(match api {
                    Ok(api) => job(api).map_err(|e| e.to_string()),
                    Err(e) => Err(e.to_owned()),
                });
            }))
            .map_err(|_| GONE.to_owned())?;
        result.recv().map_err(|_| GONE.to_owned())?
    }
}

// Spawns the owner thread the first time a handle is requested.
fn owner() -> &'static Sender<Job> {
    OWNER.get_or_init(|| {
        let (jobs, queue) = mpsc::channel();
        thread::Builder::new()
            .name("input-hub-hid".into())
            .spawn(move || serve(queue))
            .expect("failed to spawn the hidapi owner thread");
        jobs
    })
}

// The owner thread: create the API, then serve jobs until the process ends.
// The API is never recreated. If it cannot be created, every job receives
// that error instead.
fn serve(jobs: mpsc::Receiver<Job>) {
    // The one HidApi::new() in the crate. It has to happen here: hidapi binds
    // its global state to the thread that runs it first.
    let mut api = HidApi::new().map_err(|e| e.to_string());
    #[cfg(target_os = "macos")]
    if let Ok(api) = &mut api {
        api.set_open_exclusive(false);
    }
    while let Ok(job) = jobs.recv() {
        ON_OWNER.with(|f| f.set(true));
        job(match &mut api {
            Ok(api) => Ok(api),
            Err(e) => Err(e.as_str()),
        });
        ON_OWNER.with(|f| f.set(false));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        ffi::CString,
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    #[test]
    fn jobs_run_on_one_thread_other_than_the_caller() {
        let hid = HidContext::start();
        let owner = hid.run(|_| Ok(thread::current().id())).unwrap();
        assert_ne!(owner, thread::current().id());
        let callers: Vec<_> = (0..4)
            .map(|_| {
                thread::spawn(|| {
                    HidContext::start().run(|_| Ok(thread::current().id())).unwrap()
                })
            })
            .collect();
        for caller in callers {
            assert_eq!(caller.join().unwrap(), owner);
        }
    }

    #[test]
    fn jobs_from_concurrent_callers_never_overlap_and_all_complete() {
        static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);
        static PEAK: AtomicUsize = AtomicUsize::new(0);
        static DONE: AtomicUsize = AtomicUsize::new(0);
        let callers: Vec<_> = (0..8)
            .map(|_| {
                thread::spawn(|| {
                    let hid = HidContext::start();
                    for _ in 0..20 {
                        hid.run(|_| {
                            let now = IN_FLIGHT.fetch_add(1, Ordering::AcqRel) + 1;
                            PEAK.fetch_max(now, Ordering::AcqRel);
                            thread::sleep(Duration::from_millis(1));
                            IN_FLIGHT.fetch_sub(1, Ordering::AcqRel);
                            DONE.fetch_add(1, Ordering::AcqRel);
                            Ok(())
                        })
                        .unwrap();
                    }
                })
            })
            .collect();
        for caller in callers {
            caller.join().unwrap();
        }
        assert_eq!(DONE.load(Ordering::Acquire), 8 * 20);
        assert_eq!(PEAK.load(Ordering::Acquire), 1);
    }

    #[test]
    fn one_api_serves_every_job_and_devices_refreshes_it() {
        let hid = HidContext::start();
        hid.devices().unwrap();
        hid.run(|api| api.reset_devices()).unwrap();
        // A new HidApi would have enumerated by now; the shared one only does
        // so when a snapshot is requested.
        assert_eq!(hid.run(|api| Ok(api.device_list().count())).unwrap(), 0);
        hid.devices().unwrap();
    }

    #[test]
    fn a_failing_job_returns_its_error_and_the_owner_keeps_serving() {
        let hid = HidContext::start();
        let missing = CString::new("/no/such/hid/device").unwrap();
        let err = hid.open(&missing).unwrap_err();
        assert!(!err.is_empty());
        hid.run(|_| Ok(())).unwrap();
    }

    #[test]
    fn a_job_may_not_wait_on_the_owner() {
        let hid = HidContext::start();
        let inner = HidContext::start();
        let err = hid
            .run(move |_| Ok(inner.run(|_| Ok(())).unwrap_err()))
            .unwrap();
        assert!(err.contains("inside a job"), "{err}");
        // The owner still serves after refusing.
        hid.run(|_| Ok(())).unwrap();
    }
}
