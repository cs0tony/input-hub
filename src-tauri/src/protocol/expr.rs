//! The expression language has no access to I/O, clocks or host functions. Its
//! only effects are on per-operation fuel; arrays in results are bounded too.
use super::{Result, Scope};
use serde_json::{json, Value};

const MAX_ARRAY: usize = 16_384;
const DEPTH: usize = 32;

pub(super) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub(super) fn validate(e: &Value) -> Result<()> {
    fn check(e: &Value, depth: usize) -> Result<()> {
        if depth > DEPTH {
            return Err("expression too deep".into());
        }
        match e {
            Value::String(s) => {
                if let Some(path) = s.strip_prefix('$') {
                    if !path.split('.').all(valid_name) {
                        return Err(format!("invalid value path {s}"));
                    }
                }
            }
            Value::Array(a) => {
                if a.len() > MAX_ARRAY {
                    return Err("expression array too large".into());
                }
                if let Some(op) = operator(a) {
                    let n = a.len() - 1;
                    let arity = match op {
                        "not" | "len" | "u16le" | "u16be" | "u32le" | "u32be" | "utf8" | "text"
                        | "isBytes" | "lowBytes" | "str" | "trim" | "bool" | "byte" => n == 1,
                        "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "sub" | "div" | "mod" | "shl"
                        | "shr" | "at" | "chunks" | "read16le" | "read16be" | "read32le"
                        | "read32be" | "split" | "hex" | "decimal" | "repeat" => n == 2,
                        "min" | "max" | "add" | "mul" | "bitOr" | "bitAnd" | "concat" | "and"
                        | "or" | "default" => n >= 1,
                        "slice" => (2..=3).contains(&n),
                        "range" => (1..=3).contains(&n),
                        "if" | "patch" | "clamp" | "replace" => n == 3,
                        _ => return Err(format!("unknown expression {op}")),
                    };
                    if !arity {
                        return Err(format!("wrong operand count for {op}"));
                    }
                }
                for v in a {
                    check(v, depth + 1)?;
                }
            }
            Value::Object(map) => {
                for v in map.values() {
                    check(v, depth + 1)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    check(e, 0)
}

pub(super) fn operator(a: &[Value]) -> Option<&str> {
    a.first()?.as_str().filter(|op| !op.starts_with('$'))
}

pub(super) fn fits(v: &Value, remaining: u8) -> bool {
    remaining > 0
        && match v {
            Value::Array(list) => list.iter().all(|v| fits(v, remaining - 1)),
            Value::Object(map) => map.values().all(|v| fits(v, remaining - 1)),
            _ => true,
        }
}

pub(super) fn weight(v: &Value) -> usize {
    1 + match v {
        Value::Array(a) => a.iter().map(weight).sum(),
        Value::Object(o) => o.iter().map(|(k, v)| k.len() + weight(v)).sum(),
        Value::String(s) => s.len(),
        _ => 0,
    }
}

fn int(v: &Value) -> Result<i64> {
    match v {
        Value::Bool(b) => Ok(*b as i64),
        _ => v.as_i64().ok_or_else(|| "expected integer".into()),
    }
}
pub(super) fn size(v: &Value) -> Result<usize> {
    usize::try_from(int(v)?).map_err(|_| "expected non-negative length or index".into())
}
fn string(v: &Value) -> Result<&str> {
    v.as_str().ok_or_else(|| "expected string".into())
}
fn array(v: &Value) -> Result<&[Value]> {
    v.as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "expected array".into())
}
fn bounded(n: usize) -> Result<usize> {
    if n > MAX_ARRAY {
        Err("expression result too large".into())
    } else {
        Ok(n)
    }
}
pub(super) fn truth(v: &Value) -> Result<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Null => Ok(false),
        _ => Ok(int(v)? != 0),
    }
}
pub(super) fn bytes(v: &Value) -> Result<Vec<u8>> {
    let input = match v {
        Value::Array(a) => a.as_slice(),
        _ => std::slice::from_ref(v),
    };
    input
        .iter()
        .map(|v| u8::try_from(int(v)?).map_err(|_| "expected byte (0..255)".into()))
        .collect()
}
fn lookup<'a>(scope: &'a Scope, path: &str) -> &'a Value {
    let mut parts = path.split('.');
    let mut value = scope
        .get(parts.next().unwrap_or_default())
        .unwrap_or(&Value::Null);
    for name in parts {
        value = if value.is_array() {
            name.parse::<usize>()
                .ok()
                .and_then(|index| value.get(index))
        } else {
            value.get(name)
        }
        .unwrap_or(&Value::Null);
    }
    value
}

pub(super) struct Fuel(usize);
impl Default for Fuel {
    fn default() -> Self {
        Self(4_000_000)
    }
}
impl Fuel {
    pub fn charge(&mut self, n: usize) -> Result<()> {
        self.0 = self
            .0
            .checked_sub(n)
            .ok_or("protocol value budget exceeded")?;
        Ok(())
    }
    pub fn eval(&mut self, e: &Value, scope: &Scope) -> Result<Value> {
        let v = self.eval_inner(e, scope)?;
        // A short loop could otherwise construct an increasingly nested value
        // and exceed the stack budget during clone/serialization.
        if !fits(&v, 48) {
            return Err("expression result nested too deeply".into());
        }
        Ok(v)
    }
    fn eval_inner(&mut self, e: &Value, scope: &Scope) -> Result<Value> {
        self.charge(1)?;
        match e {
            Value::String(s) if s.starts_with('$') => {
                let v = lookup(scope, &s[1..]);
                self.charge(weight(v))?;
                Ok(v.clone())
            }
            Value::String(s) => {
                self.charge(s.len())?;
                Ok(e.clone())
            }
            Value::Object(obj) => {
                let mut out = Scope::new();
                for (k, v) in obj {
                    self.charge(k.len())?;
                    out.insert(k.clone(), self.eval_inner(v, scope)?);
                }
                Ok(Value::Object(out))
            }
            Value::Array(a) => {
                let Some(op) = operator(a) else {
                    return a
                        .iter()
                        .map(|v| self.eval_inner(v, scope))
                        .collect::<Result<Vec<_>>>()
                        .map(Value::Array);
                };
                let args = &a[1..];
                // Short circuit conditions and defaults. A branch may legally
                // reference a variable or byte offset absent in the other branch.
                match op {
                    "if" => {
                        return if truth(&self.eval_inner(&args[0], scope)?)? {
                            self.eval_inner(&args[1], scope)
                        } else {
                            self.eval_inner(&args[2], scope)
                        }
                    }
                    "and" | "or" => {
                        for arg in args {
                            if truth(&self.eval_inner(arg, scope)?)? == (op == "or") {
                                return Ok(Value::Bool(op == "or"));
                            }
                        }
                        return Ok(Value::Bool(op == "and"));
                    }
                    "default" => {
                        for arg in args {
                            let v = self.eval_inner(arg, scope)?;
                            if !v.is_null() {
                                return Ok(v);
                            }
                        }
                        return Ok(Value::Null);
                    }
                    _ => {}
                }
                let values = args
                    .iter()
                    .map(|v| self.eval_inner(v, scope))
                    .collect::<Result<Vec<_>>>()?;
                let r = apply(op, &values).map_err(|e| format!("{op}: {e}"))?;
                self.charge(weight(&r))?;
                Ok(r)
            }
            _ => Ok(e.clone()),
        }
    }
}

fn apply(op: &str, a: &[Value]) -> Result<Value> {
    let x = &a[0];
    let n = |i: usize| int(&a[i]);
    let u = |i: usize| size(&a[i]);
    let num = |v: i64| Value::from(v);
    let arithmetic = || "numeric overflow or zero divisor".to_string();
    Ok(match op {
        "isBytes" => Value::Bool(
            x.as_array()
                .is_some_and(|a| a.iter().all(|n| n.as_u64().is_some_and(|n| n <= 255))),
        ),
        "eq" => Value::Bool(x == &a[1]),
        "ne" => Value::Bool(x != &a[1]),
        "lt" => Value::Bool(n(0)? < n(1)?),
        "le" => Value::Bool(n(0)? <= n(1)?),
        "gt" => Value::Bool(n(0)? > n(1)?),
        "ge" => Value::Bool(n(0)? >= n(1)?),
        "bool" => Value::Bool(truth(x)?),
        "not" => Value::Bool(!truth(x)?),
        "byte" => num(n(0)? & 255),
        "min" | "max" | "add" | "mul" | "bitAnd" | "bitOr" => {
            let mut acc = n(0)?;
            for v in &a[1..] {
                let j = int(v)?;
                acc = match op {
                    "min" => acc.min(j),
                    "max" => acc.max(j),
                    "add" => acc.checked_add(j).ok_or_else(arithmetic)?,
                    "mul" => acc.checked_mul(j).ok_or_else(arithmetic)?,
                    "bitAnd" => acc & j,
                    _ => acc | j,
                };
            }
            num(acc)
        }
        "sub" => num(n(0)?.checked_sub(n(1)?).ok_or_else(arithmetic)?),
        "div" => num(n(0)?.checked_div(n(1)?).ok_or_else(arithmetic)?),
        "mod" => num(n(0)?.checked_rem(n(1)?).ok_or_else(arithmetic)?),
        "shl" | "shr" => {
            let shift = u32::try_from(u(1)?).map_err(|_| arithmetic())?;
            num(if op == "shl" {
                let initial = n(0)?;
                initial
                    .checked_shl(shift)
                    .filter(|v| (*v >> shift) == initial)
            } else {
                n(0)?.checked_shr(shift)
            }
            .ok_or_else(arithmetic)?)
        }
        "clamp" => {
            if n(1)? > n(2)? {
                return Err("invalid clamp range".into());
            }
            num(n(0)?.clamp(n(1)?, n(2)?))
        }
        "len" => Value::from(match x {
            Value::Null => 0,
            Value::String(s) => s.len(),
            _ => array(x)?.len(),
        }),
        "range" => {
            let (start, end) = if a.len() == 1 {
                (0, u(0)?)
            } else {
                (u(0)?, u(1)?)
            };
            let step = if a.len() == 3 { u(2)? } else { 1 };
            if step == 0 || start > end {
                return Err("invalid range".into());
            }
            bounded((end - start).div_ceil(step))?;
            Value::Array((start..end).step_by(step).map(Value::from).collect())
        }
        "slice" => {
            let data = array(x)?;
            let start = u(1)?;
            let end = if a.len() == 3 { u(2)? } else { data.len() };
            Value::Array(data.get(start..end).ok_or("slice out of range")?.to_vec())
        }
        "at" => if let Some(k) = a[1].as_str() {
            x.get(k)
        } else {
            x.get(u(1)?)
        }
        .ok_or("missing element")?
        .clone(),
        "chunks" => {
            let len = u(1)?;
            if len == 0 {
                return Err("zero chunk size".into());
            }
            Value::Array(
                array(x)?
                    .chunks(len)
                    .map(|v| Value::Array(v.to_vec()))
                    .collect(),
            )
        }
        "repeat" => {
            let count = u(1)?;
            bounded(weight(x).saturating_mul(count))?;
            Value::Array(vec![x.clone(); count])
        }
        "concat" if x.is_string() => {
            let mut out = String::new();
            for v in a {
                out.push_str(string(v)?);
                bounded(out.len())?;
            }
            Value::String(out)
        }
        "concat" => {
            let mut out = vec![];
            for v in a {
                let v = array(v)?;
                bounded(out.len() + v.len())?;
                out.extend_from_slice(v);
            }
            Value::Array(out)
        }
        "patch" => {
            let mut data = bytes(x)?;
            let start = u(1)?;
            let patch = bytes(&a[2])?;
            data.get_mut(start..start.saturating_add(patch.len()))
                .ok_or("patch out of range")?
                .copy_from_slice(&patch);
            json!(data)
        }
        "u16le" | "u16be" | "u32le" | "u32be" => {
            let num = u32::try_from(n(0)?).map_err(|_| arithmetic())?;
            let mut data = if op.contains("16") {
                u16::try_from(num)
                    .map_err(|_| arithmetic())?
                    .to_le_bytes()
                    .to_vec()
            } else {
                num.to_le_bytes().to_vec()
            };
            if op.ends_with("be") {
                data.reverse();
            }
            json!(data)
        }
        "read16be" | "read16le" | "read32be" | "read32le" => {
            let len = if op.contains("16") { 2 } else { 4 };
            let start = u(1)?;
            let mut b = [0u8; 4];
            for (i, v) in array(x)?
                .get(start..start.saturating_add(len))
                .ok_or("short buffer")?
                .iter()
                .enumerate()
            {
                b[i] = u8::try_from(int(v)?).map_err(|_| arithmetic())?;
            }
            if op.ends_with("be") {
                b[..len].reverse();
            }
            Value::from(u32::from_le_bytes(b))
        }
        "str" => Value::String(if x.is_string() {
            string(x)?.to_string()
        } else {
            n(0)?.to_string()
        }),
        "utf8" => json!(string(x)?.as_bytes()),
        "lowBytes" => json!(string(x)?
            .encode_utf16()
            .map(|v| v as u8)
            .collect::<Vec<_>>()),
        "text" => Value::String(
            String::from_utf8_lossy(&bytes(x)?)
                .trim_end_matches('\0')
                .into(),
        ),
        "trim" => Value::String(string(x)?.trim().to_string()),
        "hex" => Value::String(format!("{:0width$x}", n(0)?, width = u(1)?.min(32))),
        "decimal" => {
            let p = u(1)?.min(9);
            Value::String(format!("{:.*}", p, n(0)? as f64 / 10f64.powi(p as i32)))
        }
        "split" => json!(string(x)?.split(string(&a[1])?).collect::<Vec<_>>()),
        "replace" => {
            let (s, from, to) = (string(x)?, string(&a[1])?, string(&a[2])?);
            bounded(
                s.len().saturating_add(
                    s.matches(from)
                        .count()
                        .saturating_mul(to.len().saturating_sub(from.len())),
                ),
            )?;
            Value::String(s.replace(from, to))
        }
        _ => return Err("unknown expression".into()),
    })
}
