//! Report descriptors for the exact interface enumerated by hidapi.
//! Reading descriptor metadata must not send HID reports to the keyboard.
use super::HidContext;
use hidapi::DeviceInfo;

#[cfg(target_os = "macos")]
pub(super) fn report_descriptor(_: &HidContext, d: &DeviceInfo) -> Option<Vec<u8>> {
    use core_foundation::{
        base::{CFAllocatorRef, CFType, CFTypeRef, TCFType},
        data::CFData,
        dictionary::{CFDictionaryRef, CFMutableDictionaryRef},
        string::{CFString, CFStringRef},
    };

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IORegistryEntryIDMatching(id: u64) -> CFMutableDictionaryRef;
        fn IOServiceGetMatchingService(port: u32, matching: CFDictionaryRef) -> u32;
        fn IORegistryEntryCreateCFProperty(
            entry: u32,
            key: CFStringRef,
            allocator: CFAllocatorRef,
            options: u32,
        ) -> CFTypeRef;
        fn IOObjectRelease(object: u32) -> i32;
    }

    // hidapi uses the IOHIDDevice registry entry ID in decimal, not the USB
    // location. The cached property is available without opening the device.
    let id = d
        .path()
        .to_str()
        .ok()?
        .strip_prefix("DevSrvsID:")?
        .parse()
        .ok()?;
    let key = CFString::new("ReportDescriptor");
    // SAFETY: GetMatchingService consumes the dictionary. The returned service
    // is released once, and CFType takes ownership of the copied property.
    let property = unsafe {
        let matching = IORegistryEntryIDMatching(id);
        if matching.is_null() {
            return None;
        }
        let service = IOServiceGetMatchingService(0, matching);
        if service == 0 {
            return None;
        }
        let value = IORegistryEntryCreateCFProperty(
            service,
            key.as_concrete_TypeRef(),
            std::ptr::null(),
            0,
        );
        IOObjectRelease(service);
        if value.is_null() {
            return None;
        }
        CFType::wrap_under_create_rule(value)
    };
    let data = property.downcast_into::<CFData>()?;
    (!data.is_empty()).then(|| data.bytes().to_vec())
}

#[cfg(target_os = "linux")]
pub(super) fn report_descriptor(_: &HidContext, d: &DeviceInfo) -> Option<Vec<u8>> {
    // The hidraw backend exposes one /dev/hidrawN path per HID interface.
    let index: u32 = d
        .path()
        .to_str()
        .ok()?
        .strip_prefix("/dev/hidraw")?
        .parse()
        .ok()?;
    let path = format!("/sys/class/hidraw/hidraw{index}/device/report_descriptor");
    let bytes = std::fs::read(path).ok()?;
    (!bytes.is_empty()).then_some(bytes)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub(super) fn report_descriptor(hid: &HidContext, d: &DeviceInfo) -> Option<Vec<u8>> {
    // On Windows hidapi reconstructs the descriptor from the OS preparsed
    // data for this collection. Release the shared handle immediately.
    let path = d.path().to_owned();
    hid.run(move |api| {
        let mut bytes = vec![0; hidapi::MAX_REPORT_DESCRIPTOR_SIZE + 1];
        let len = api.open_path(&path)?.get_report_descriptor(&mut bytes)?;
        Ok((len != 0 && len < bytes.len()).then(|| {
            bytes.truncate(len);
            bytes
        }))
    })
    .ok()?
}
