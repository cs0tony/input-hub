//! HID framing, response collection and I/O limits. No device or packet types
//! are known to the host. All report offsets are payload-relative.
use super::{
    check_name,
    expr::{bytes, operator, truth, validate, Fuel},
    Result, Scope, Vm,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Output,
    Feature,
}
#[derive(Clone, Copy, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
enum ReadId {
    #[default]
    Required,
    Auto,
    None,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Transport {
    kind: Kind,
    report_id: u8,
    size: usize,
    #[serde(default)]
    read_id: ReadId,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Command {
    transport: Option<Transport>,
    fields: BTreeMap<usize, Value>,
    checksum: Option<Checksum>,
    response: Option<Response>,
    #[serde(default)]
    interval_ms: u64,
    mark: Option<String>,
    #[serde(default)]
    retry_ms: Vec<u64>,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Algorithm {
    Sum8,
    Sum8Complement,
    None,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Checksum {
    algorithm: Algorithm,
    #[serde(default)]
    include_report_id: bool,
    #[serde(default)]
    start: usize,
    #[serde(default)]
    end_exclusive: usize,
    #[serde(default)]
    target: usize,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Mode {
    None,
    Match,
    Optional,
    Collect,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Response {
    mode: Mode,
    when: Option<Value>,
    #[serde(default)]
    match_first: bool,
    #[serde(default = "timeout")]
    timeout_ms: u64,
    #[serde(default = "attempts")]
    max_attempts: usize,
    #[serde(default)]
    retry_interval_ms: u64,
    #[serde(default)]
    retry_intervals_ms: Vec<u64>,
    #[serde(default = "poll_interval")]
    poll_interval_ms: u64,
    collect: Option<Collect>,
}

fn timeout() -> u64 {
    1000
}
fn attempts() -> usize {
    1
}
fn poll_interval() -> u64 {
    30
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Collect {
    page_offset: usize,
    #[serde(default)]
    little_endian: bool,
    length_offset: usize,
    data_offset: usize,
    page_size: usize,
    total: usize,
    required_length_offset: Option<usize>,
    #[serde(default)]
    header_size: usize,
}

impl Transport {
    pub(super) fn validate(&self) -> Result<()> {
        if !(1..=4096).contains(&self.size) {
            return Err("report size must be 1..4096".into());
        }
        Ok(())
    }
    fn normalize(&self, raw: &[u8]) -> Option<Value> {
        if raw.is_empty() {
            return None;
        }
        let has_id = raw[0] == self.report_id;
        let payload = match self.read_id {
            ReadId::Required if !has_id => return None,
            ReadId::Required => &raw[1..],
            ReadId::Auto if has_id => &raw[1..],
            _ => raw,
        };
        if payload.is_empty() || payload.len() > self.size {
            return None;
        }
        Some(json!(payload))
    }
}

impl Command {
    pub(super) fn validate(&self, base: &Transport) -> Result<()> {
        let t = self.transport.as_ref().unwrap_or(base);
        t.validate()?;
        if self.fields.is_empty() {
            return Err("empty field map".into());
        }
        if self.interval_ms > 5000
            || self.retry_ms.len() > 6
            || self.retry_ms.iter().any(|n| *n > 5000)
        {
            return Err("invalid send timing".into());
        }
        if let Some(key) = &self.mark {
            check_name(key)?;
        }
        let mut used = vec![false; t.size];
        for (&offset, v) in &self.fields {
            validate(v)?;
            // Reserve known widths at install time. Expressions are checked
            // again at their actual length before touching HID.
            let length = match v {
                Value::Number(_) | Value::Bool(_) => bytes(v)?.len(),
                Value::String(s) if s.starts_with('$') => 1,
                Value::Array(a) => match operator(a) {
                    Some("u16le" | "u16be") => 2,
                    Some("u32le" | "u32be") => 4,
                    Some(_) => 1,
                    None => {
                        for item in a {
                            match item {
                                Value::Number(_) | Value::Bool(_) => {
                                    bytes(item)?;
                                }
                                Value::String(s) if s.starts_with('$') => {}
                                Value::Array(e) if operator(e).is_some() => {}
                                _ => return Err("expected byte expression".into()),
                            }
                        }
                        a.len()
                    }
                },
                _ => return Err("expected bytes or byte expression".into()),
            };
            if length == 0 || offset >= t.size {
                return Err("field out of range".into());
            }
            let span = used
                .get_mut(offset..offset + length)
                .ok_or("field out of range")?;
            if span.iter().any(|b| *b) {
                return Err("overlapping fields".into());
            }
            span.fill(true);
        }
        if let Some(c) = &self.checksum {
            if c.algorithm != Algorithm::None
                && (c.start >= c.end_exclusive
                    || c.end_exclusive > t.size
                    || c.target >= t.size
                    || used[c.target])
            {
                return Err("invalid checksum range or target".into());
            }
        }
        if let Some(r) = &self.response {
            if let Some(condition) = &r.when {
                validate(condition)?;
            }
            if !(1..=10).contains(&r.max_attempts)
                || !(1..=15000).contains(&r.timeout_ms)
                || r.retry_interval_ms > 5000
                || !r.retry_intervals_ms.is_empty()
                    && (r.retry_intervals_ms.len() + 1 != r.max_attempts
                        || r.retry_interval_ms > 0
                        || r.retry_intervals_ms.iter().any(|n| *n > 5000))
                || !(1..=1000).contains(&r.poll_interval_ms)
            {
                return Err("invalid response timing".into());
            }
            if (r.mode == Mode::Collect) != r.collect.is_some() {
                return Err("collection parameters must match mode".into());
            }
            if let Some(c) = &r.collect {
                if c.page_offset.saturating_add(2) > c.data_offset
                    || c.length_offset >= c.data_offset
                    || (c.page_offset..c.page_offset.saturating_add(2)).contains(&c.length_offset)
                    || c.data_offset.saturating_add(c.page_size) > t.size
                    || !(1..=255).contains(&c.page_size)
                    || c.total == 0
                    || c.total > 16384
                    || c.total.div_ceil(c.page_size) > 512
                    || c.header_size > c.total
                    || c.required_length_offset.is_some_and(|k| k >= c.header_size)
                {
                    return Err("invalid collection parameters".into());
                }
            }
        }
        Ok(())
    }

    fn build(&self, t: &Transport, scope: &Scope, fuel: &mut Fuel) -> Result<Vec<u8>> {
        let mut out = vec![0; t.size + 1];
        out[0] = t.report_id;
        let mut next = 0;
        for (&offset, v) in &self.fields {
            let data = bytes(&fuel.eval(v, scope)?)?;
            next = if offset >= next {
                offset + data.len()
            } else {
                return Err("overlapping fields".into());
            };
            if self.checksum.as_ref().is_some_and(|c| {
                c.algorithm != Algorithm::None && (offset..next).contains(&c.target)
            }) {
                return Err("checksum overwrites data".into());
            }
            out.get_mut(offset + 1..next + 1)
                .ok_or("field exceeds report size")?
                .copy_from_slice(&data);
        }
        if let Some(c) = &self.checksum {
            if c.algorithm != Algorithm::None {
                let target = c.target + 1;
                let seed = if c.include_report_id { t.report_id } else { 0 };
                let value = out[c.start + 1..c.end_exclusive + 1]
                    .iter()
                    .fold(seed, |a, b| a.wrapping_add(*b));
                out[target] = if c.algorithm == Algorithm::Sum8Complement {
                    !value
                } else {
                    value
                };
            }
        }
        Ok(out)
    }
}

struct Pages<'a> {
    spec: &'a Collect,
    out: Vec<u8>,
    seen: Vec<usize>,
}
impl<'a> Pages<'a> {
    fn new(spec: &'a Collect) -> Self {
        Self {
            spec,
            out: vec![0; spec.total],
            seen: vec![0; spec.total.div_ceil(spec.page_size)],
        }
    }
    /// Short pages are never valid input for writing back a complete bank.
    /// A directory may explicitly declare the extent of a short record.
    fn push(&mut self, rx: &Value) -> Result<Option<Value>> {
        let b = bytes(rx)?;
        let c = self.spec;
        if b.len() <= c.length_offset || b.len() < c.page_offset + 2 {
            return Ok(None);
        }
        let page = [b[c.page_offset], b[c.page_offset + 1]];
        let id = if c.little_endian {
            u16::from_le_bytes(page)
        } else {
            u16::from_be_bytes(page)
        } as usize;
        let len = b[c.length_offset] as usize;
        if id >= self.seen.len() || len == 0 || len > c.page_size || c.data_offset + len > b.len() {
            return Ok(None);
        }
        let start = id * c.page_size;
        let count = len.min(c.total - start);
        if c.required_length_offset.is_none() && len != c.page_size.min(c.total - start)
            || self.seen[id] > count
        {
            return Ok(None);
        }
        self.out[start..start + count].copy_from_slice(&b[c.data_offset..c.data_offset + count]);
        self.seen[id] = count;
        let needed = if let Some(pos) = c.required_length_offset {
            if self.seen[pos / c.page_size] <= pos % c.page_size {
                return Ok(None);
            }
            let end = c.header_size + self.out[pos] as usize;
            if end > self.out.len() {
                return Err("record directory exceeds buffer".into());
            }
            end
        } else {
            c.total
        };
        if self
            .seen
            .iter()
            .enumerate()
            .any(|(i, n)| *n < needed.saturating_sub(i * c.page_size).min(c.page_size))
        {
            return Ok(None);
        }
        self.out[needed..].fill(0);
        Ok(Some(json!(self.out)))
    }
}

pub(super) trait Link {
    fn send(&mut self, t: &Transport, packet: &[u8]) -> Result<()>;
    fn recv(&mut self, t: &Transport, ms: i32) -> Result<Option<Vec<u8>>>;
    fn sleep(&self, d: Duration) {
        std::thread::sleep(d);
    }
    fn poll(&mut self, t: &Transport) -> Result<Option<Value>> {
        let input = Transport {
            kind: Kind::Output,
            ..*t
        };
        Ok(self.recv(&input, 1)?.and_then(|raw| t.normalize(&raw)))
    }
}

impl Link for hidapi::HidDevice {
    fn send(&mut self, t: &Transport, packet: &[u8]) -> Result<()> {
        match t.kind {
            Kind::Output => {
                let n = self.write(packet).map_err(|e| e.to_string())?;
                // Some platforms omit the leading zero for unnumbered reports.
                if n != packet.len() && !(t.report_id == 0 && n == t.size) {
                    return Err(format!("short HID write ({n} bytes)"));
                }
            }
            Kind::Feature => self
                .send_feature_report(packet)
                .map_err(|e| e.to_string())?,
        }
        Ok(())
    }
    fn recv(&mut self, t: &Transport, ms: i32) -> Result<Option<Vec<u8>>> {
        let mut raw = vec![0; t.size + 1];
        let n = match t.kind {
            Kind::Output => self.read_timeout(&mut raw, ms),
            Kind::Feature => {
                raw[0] = t.report_id;
                self.get_feature_report(&mut raw)
            }
        }
        .map_err(|e| e.to_string())?;
        raw.truncate(n);
        Ok((n > 0).then_some(raw))
    }
}

#[cfg(test)]
#[derive(Default)]
pub(super) struct Mock {
    pub tx: Vec<Vec<u8>>,
    pub rx: std::collections::VecDeque<Vec<u8>>,
    pub state: super::Runtime,
}
#[cfg(test)]
impl Link for Mock {
    fn send(&mut self, _: &Transport, packet: &[u8]) -> Result<()> {
        self.tx.push(packet.to_vec());
        Ok(())
    }
    fn recv(&mut self, _: &Transport, _: i32) -> Result<Option<Vec<u8>>> {
        Ok(self.rx.pop_front())
    }
    fn sleep(&self, _: Duration) {}
}

enum ReadOutcome {
    Data(Value),
    Timeout,
    TransportError(String),
}

impl Vm<'_> {
    fn transfer(&mut self) -> Result<()> {
        self.tick()?;
        self.transfers = self
            .transfers
            .checked_sub(1)
            .ok_or("report transfer budget exceeded")?;
        Ok(())
    }
    pub(super) fn exchange(&mut self, cmd: &Command, scope: &mut Scope) -> Result<()> {
        let transport = cmd.transport.as_ref().unwrap_or(&self.program.transport);
        let packet = cmd.build(transport, scope, &mut self.fuel)?;
        scope.insert("tx".into(), json!(&packet[1..]));
        scope.insert("rx".into(), Value::Null);
        let response = cmd.response.as_ref().filter(|r| r.mode != Mode::None);
        let attempts = response.map_or(1, |r| r.max_attempts);
        let mut reason = "HID response timeout".to_owned();
        for attempt in 0..attempts {
            if let Some(r) = response.filter(|_| attempt > 0) {
                let ms = r
                    .retry_intervals_ms
                    .get(attempt - 1)
                    .copied()
                    .unwrap_or(r.retry_interval_ms);
                self.delay(ms, None)?;
            }
            self.delay(cmd.interval_ms, Some("sent"))?;
            let mut sent = false;
            for delivery in 0..=cmd.retry_ms.len() {
                if delivery > 0 {
                    self.delay(cmd.retry_ms[delivery - 1], None)?;
                }
                self.transfer()?;
                match self.dev.send(transport, &packet) {
                    Ok(()) => {
                        let now = Instant::now();
                        self.state.stamps.insert("sent".into(), now);
                        if let Some(k) = &cmd.mark {
                            self.state.stamps.insert(k.clone(), now);
                        }
                        sent = true;
                        break;
                    }
                    Err(e) => reason = e,
                }
            }
            if !sent {
                continue;
            }
            let Some(r) = response else { return Ok(()) };
            match self.response(transport, r, scope)? {
                ReadOutcome::Data(v) => {
                    scope.insert("rx".into(), v);
                    return Ok(());
                }
                ReadOutcome::Timeout if r.mode == Mode::Optional => {
                    scope.insert("rx".into(), Value::Null);
                    return Ok(());
                }
                ReadOutcome::Timeout => reason = "HID response timeout".into(),
                ReadOutcome::TransportError(e) => reason = e,
            }
        }
        Err(reason)
    }
    fn response(&mut self, t: &Transport, r: &Response, scope: &mut Scope) -> Result<ReadOutcome> {
        let mut pages = r.collect.as_ref().map(Pages::new);
        let deadline = self
            .deadline
            .min(Instant::now() + Duration::from_millis(r.timeout_ms));
        while Instant::now() < deadline {
            self.transfer()?;
            let ms = deadline
                .saturating_duration_since(Instant::now())
                .as_millis()
                .max(1) as i32;
            let raw = match self.dev.recv(t, ms) {
                Ok(Some(raw)) => raw,
                Ok(None) => break,
                Err(e) => return Ok(ReadOutcome::TransportError(e)),
            };
            if let Some(rx) = t.normalize(&raw) {
                if r.match_first
                    || t.kind != Kind::Output
                    || !self.program.event(&rx, self.state, &mut self.fuel)?
                {
                    scope.insert("rx".into(), rx);
                    let matches = match &r.when {
                        None => true,
                        Some(e) => truth(&self.fuel.eval(e, scope)?)?,
                    };
                    if matches {
                        if let Some(pages) = &mut pages {
                            if let Some(output) = pages.push(&scope["rx"])? {
                                return Ok(ReadOutcome::Data(output));
                            }
                        } else {
                            return Ok(ReadOutcome::Data(scope["rx"].take()));
                        }
                    } else if r.match_first && t.kind == Kind::Output {
                        self.program
                            .event(&scope["rx"], self.state, &mut self.fuel)?;
                    }
                }
            }
            if t.kind == Kind::Feature {
                self.delay(r.poll_interval_ms, None)?;
            }
        }
        Ok(ReadOutcome::Timeout)
    }
}
