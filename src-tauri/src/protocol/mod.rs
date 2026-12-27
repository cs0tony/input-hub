//! Declarative HID protocol execution. Programs and byte offsets never include
//! hidapi's report-ID slot. A device session owns its I/O lock and one Runtime.
mod expr;
#[cfg(test)]
mod fixtures;
mod io;
#[cfg(test)]
mod tests;
#[cfg(test)]
use io::Mock;

use expr::{fits, size, truth, valid_name, validate, weight, Fuel};
use io::{Command, Link, Transport};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};
type Result<T> = std::result::Result<T, String>;
type Scope = Map<String, Value>;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Program {
    transport: Transport,
    commands: BTreeMap<String, Command>,
    operations: BTreeMap<String, Vec<Step>>,
    #[serde(default)]
    events: Vec<Event>,
    // Periodic operations are scheduled by the session owner, never by plugins.
    #[serde(default, rename = "periodic")]
    _periodic: Vec<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    when: Value,
    value: Value,
    #[serde(default)]
    cache: Scope,
}

#[derive(Debug, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Step {
    Send {
        send: String,
        #[serde(rename = "with", default)]
        args: Scope,
    },
    Call {
        call: String,
        #[serde(rename = "with", default)]
        args: Scope,
        #[serde(default, rename = "as")]
        output: Option<String>,
    },
    Set {
        set: String,
        value: Value,
    },
    Cache {
        cache: String,
        value: Value,
    },
    Assert {
        assert: Value,
        #[serde(default)]
        message: Option<String>,
    },
    Delay {
        #[serde(rename = "delayMs")]
        ms: Value,
        #[serde(default)]
        since: Option<String>,
    },
    If {
        #[serde(rename = "if")]
        test: Value,
        then: Vec<Step>,
        #[serde(rename = "else", default)]
        otherwise: Vec<Step>,
    },
    Each {
        #[serde(rename = "forEach")]
        items: Value,
        #[serde(rename = "as")]
        item: String,
        #[serde(rename = "do")]
        steps: Vec<Step>,
    },
    Return {
        #[serde(rename = "return")]
        output: Value,
    },
}

#[derive(Default, Debug)]
pub struct Runtime {
    cache: Scope,
    stamps: BTreeMap<String, Instant>,
    events: Vec<Value>,
}

impl Runtime {
    pub fn take_events(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.events)
    }
    fn remember(&mut self, key: &str, v: Value) -> Result<()> {
        if weight(&v) > 16384 || self.cache.len() >= 64 && !self.cache.contains_key(key) {
            return Err("protocol cache too large".into());
        }
        self.cache.insert(key.to_owned(), v);
        Ok(())
    }
}

impl Program {
    pub fn parse(value: &Value) -> Result<Self> {
        if !fits(value, 60) || weight(value) > 512_000 {
            return Err("protocol definition too large".into());
        }
        let program: Self = serde_json::from_value(value.clone())
            .map_err(|e| format!("invalid protocol schema: {e}"))?;
        program.transport.validate()?;
        if program.commands.is_empty() || program.operations.is_empty() {
            return Err("empty command or operation table".into());
        }
        for (name, command) in &program.commands {
            check_name(name)?;
            command
                .validate(&program.transport)
                .map_err(|e| format!("{name}: {e}"))?;
        }
        for event in &program.events {
            validate(&event.when)?;
            validate(&event.value)?;
            validate_fields(&event.cache)?;
        }
        // Reject recursive helper calls at load time, including cycles hidden
        // behind conditions that a given device may never enter.
        let mut graph = BTreeMap::new();
        for (name, steps) in &program.operations {
            check_name(name)?;
            if steps.is_empty() {
                return Err(format!("empty operation {name}"));
            }
            let mut callees = BTreeSet::new();
            program
                .validate_steps(steps, &mut callees, 0)
                .map_err(|e| format!("operation {name}: {e}"))?;
            graph.insert(name.clone(), callees);
        }
        let mut done = BTreeMap::new();
        for name in graph.keys() {
            check_calls(name, &graph, &mut BTreeSet::new(), &mut done)?;
        }
        Ok(program)
    }

    fn validate_steps(
        &self,
        steps: &[Step],
        callees: &mut BTreeSet<String>,
        depth: usize,
    ) -> Result<()> {
        if depth > 10 {
            return Err("steps nested too deeply".into());
        }
        for s in steps {
            match s {
                Step::Send { send, args } => {
                    if !self.commands.contains_key(send) {
                        return Err(format!("unknown command {send}"));
                    }
                    validate_fields(args)?;
                }
                Step::Call { call, args, output } => {
                    if !self.operations.contains_key(call) {
                        return Err(format!("unknown operation {call}"));
                    }
                    if let Some(v) = output {
                        check_var(v)?;
                    }
                    validate_fields(args)?;
                    callees.insert(call.clone());
                }
                Step::Set { set, value } | Step::Cache { cache: set, value } => {
                    check_var(set)?;
                    validate(value)?;
                }
                Step::Assert { assert, .. } | Step::Return { output: assert } => validate(assert)?,
                Step::Delay { ms, since } => {
                    validate(ms)?;
                    if ms.is_number() && size(ms)? > 5000 {
                        return Err("delay exceeds 5 seconds".into());
                    }
                    if let Some(key) = since {
                        check_name(key)?;
                    }
                }
                Step::If {
                    test,
                    then,
                    otherwise,
                } => {
                    validate(test)?;
                    self.validate_steps(then, callees, depth + 1)?;
                    self.validate_steps(otherwise, callees, depth + 1)?;
                }
                Step::Each { items, item, steps } => {
                    validate(items)?;
                    check_var(item)?;
                    if item == "index" || item == "count" {
                        return Err("reserved loop variable".into());
                    }
                    self.validate_steps(steps, callees, depth + 1)?;
                }
            }
        }
        Ok(())
    }

    pub fn has(&self, name: &str) -> bool {
        !name.starts_with('_') && self.operations.contains_key(name)
    }
    pub fn has_events(&self) -> bool {
        !self.events.is_empty()
    }

    pub fn run(
        &self,
        dev: &mut hidapi::HidDevice,
        state: &mut Runtime,
        operation: &str,
        args: Value,
    ) -> Result<Value> {
        self.execute(dev, state, operation, args)
    }

    fn execute(
        &self,
        dev: &mut dyn Link,
        state: &mut Runtime,
        operation: &str,
        args: Value,
    ) -> Result<Value> {
        if !self.has(operation) {
            return Err(format!("unsupported operation {operation}"));
        }
        if !fits(&args, 48) || weight(&args) > 65536 {
            return Err("operation input too large".into());
        }
        let args = match args {
            Value::Object(obj) => obj,
            Value::Null => Scope::new(),
            _ => return Err("operation arguments must be an object".into()),
        };
        for k in args.keys() {
            check_var(k)?;
        }
        let mut vm = Vm {
            program: self,
            state,
            dev,
            fuel: Fuel::default(),
            steps: 8192,
            transfers: 512,
            deadline: Instant::now() + Duration::from_secs(90),
        };
        vm.call(operation, args, 0)
            .map_err(|e| format!("{operation}: {e}"))
    }

    /// Nonblocking apart from a single 1ms read. Never opens a second handle.
    pub fn poll(&self, dev: &mut hidapi::HidDevice, state: &mut Runtime) -> Result<()> {
        if !self.has_events() {
            return Ok(());
        }
        if let Some(rx) = dev.poll(&self.transport)? {
            self.event(&rx, state, &mut Fuel::default())?;
        }
        Ok(())
    }
    fn event(&self, rx: &Value, state: &mut Runtime, fuel: &mut Fuel) -> Result<bool> {
        if !self.has_events() {
            return Ok(false);
        }
        let mut scope = Scope::new();
        scope.insert("rx".into(), rx.clone());
        for event in &self.events {
            if truth(&fuel.eval(&event.when, &scope)?)? {
                for (k, v) in &event.cache {
                    state.remember(k, fuel.eval(v, &scope)?)?;
                }
                let v = fuel.eval(&event.value, &scope)?;
                if weight(&v) > 8192 {
                    return Err("event too large".into());
                }
                if state.events.len() < 64 {
                    state.events.push(v);
                }
                return Ok(true);
            }
        }
        Ok(false)
    }
    #[cfg(test)]
    fn run_mock(&self, dev: &mut Mock, operation: &str, args: Value) -> Result<Value> {
        let mut state = std::mem::take(&mut dev.state);
        let res = self.execute(dev, &mut state, operation, args);
        dev.state = state;
        res
    }
}

fn check_name(name: &str) -> Result<()> {
    if name.len() > 128 || !name.split('.').all(valid_name) {
        Err(format!("invalid name {name}"))
    } else {
        Ok(())
    }
}
fn check_var(name: &str) -> Result<()> {
    if !valid_name(name) || matches!(name, "state" | "rx" | "tx") {
        Err(format!("invalid variable {name}"))
    } else {
        Ok(())
    }
}
fn validate_fields(fields: &Scope) -> Result<()> {
    for (name, v) in fields {
        check_var(name)?;
        validate(v)?;
    }
    Ok(())
}

fn check_calls(
    name: &str,
    graph: &BTreeMap<String, BTreeSet<String>>,
    path: &mut BTreeSet<String>,
    done: &mut BTreeMap<String, usize>,
) -> Result<usize> {
    if let Some(depth) = done.get(name) {
        return Ok(*depth);
    }
    if path.len() >= 8 || !path.insert(name.into()) {
        return Err(format!("recursive or too deeply nested operation {name}"));
    }
    let mut depth = 1;
    for child in &graph[name] {
        depth = depth.max(1 + check_calls(child, graph, path, done)?);
    }
    if depth > 8 {
        return Err(format!("operation too deeply nested: {name}"));
    }
    path.remove(name);
    done.insert(name.into(), depth);
    Ok(depth)
}

struct Vm<'a> {
    program: &'a Program,
    state: &'a mut Runtime,
    dev: &'a mut dyn Link,
    steps: usize,
    transfers: usize,
    deadline: Instant,
    fuel: Fuel,
}
impl Vm<'_> {
    fn tick(&mut self) -> Result<()> {
        self.steps = self
            .steps
            .checked_sub(1)
            .ok_or("operation step limit exceeded")?;
        if Instant::now() > self.deadline {
            return Err("operation deadline exceeded".into());
        }
        Ok(())
    }
    fn delay(&mut self, ms: u64, since: Option<&str>) -> Result<()> {
        if ms > 5000 {
            return Err("delay exceeds 5 seconds".into());
        }
        let wait = Duration::from_millis(ms);
        let wait = if let Some(key) = since {
            self.state
                .stamps
                .get(key)
                .map(|t| wait.saturating_sub(t.elapsed()))
                .unwrap_or_default()
        } else {
            wait
        };
        if Instant::now() + wait > self.deadline {
            return Err("operation deadline exceeded".into());
        }
        self.dev.sleep(wait);
        Ok(())
    }
    fn run_args(&mut self, fields: &Scope, scope: &Scope) -> Result<Scope> {
        fields
            .iter()
            .map(|(k, e)| Ok((k.clone(), self.fuel.eval(e, scope)?)))
            .collect()
    }
    fn call(&mut self, name: &str, mut args: Scope, depth: usize) -> Result<Value> {
        self.sync_cache(&mut args)?;
        Ok(self
            .steps(&self.program.operations[name], &mut args, depth)?
            .unwrap_or(Value::Bool(true)))
    }
    fn sync_cache(&mut self, scope: &mut Scope) -> Result<()> {
        self.fuel
            .charge(self.state.cache.values().map(weight).sum())?;
        scope.insert("state".into(), Value::Object(self.state.cache.clone()));
        Ok(())
    }
    fn steps(&mut self, steps: &[Step], scope: &mut Scope, depth: usize) -> Result<Option<Value>> {
        if depth > 24 {
            return Err("operation nesting limit exceeded".into());
        }
        for step in steps {
            self.tick()?;
            match step {
                Step::Assert { assert, message } => {
                    if !truth(&self.fuel.eval(assert, scope)?)? {
                        return Err(message
                            .clone()
                            .unwrap_or_else(|| "parameter check failed".into()));
                    }
                }
                Step::Delay { ms, since } => {
                    let ms = size(&self.fuel.eval(ms, scope)?)?;
                    self.delay(ms as u64, since.as_deref())?;
                }
                Step::Set { set, value } => {
                    scope.insert(set.clone(), self.fuel.eval(value, scope)?);
                }
                Step::Cache { cache, value } => {
                    self.state.remember(cache, self.fuel.eval(value, scope)?)?;
                    self.sync_cache(scope)?;
                }
                Step::Send { send, args } => {
                    let values = self.run_args(args, scope)?;
                    let prev = bind(scope, values);
                    self.exchange(&self.program.commands[send], scope)
                        .map_err(|e| format!("{send}: {e}"))?;
                    unbind(scope, prev);
                    self.sync_cache(scope)?;
                }
                Step::Call { call, args, output } => {
                    let values = self.run_args(args, scope)?;
                    let result = self.call(call, values, depth + 1)?;
                    if let Some(out) = output {
                        scope.insert(out.clone(), result);
                    }
                    self.sync_cache(scope)?;
                }
                Step::If {
                    test,
                    then,
                    otherwise,
                } => {
                    let block = if truth(&self.fuel.eval(test, scope)?)? {
                        then
                    } else {
                        otherwise
                    };
                    if let Some(value) = self.steps(block, scope, depth + 1)? {
                        return Ok(Some(value));
                    }
                }
                Step::Each { items, item, steps } => {
                    let Value::Array(list) = self.fuel.eval(items, scope)? else {
                        return Err("forEach expects an array".into());
                    };
                    let count = list.len();
                    if count > 1024 {
                        return Err("too many loop iterations".into());
                    }
                    for (index, v) in list.into_iter().enumerate() {
                        self.tick()?;
                        let values = Scope::from_iter([
                            (item.clone(), v),
                            ("index".into(), Value::from(index)),
                            ("count".into(), Value::from(count)),
                        ]);
                        let prev = bind(scope, values);
                        if let Some(result) = self.steps(steps, scope, depth + 1)? {
                            return Ok(Some(result));
                        }
                        unbind(scope, prev);
                    }
                }
                Step::Return { output } => return Ok(Some(self.fuel.eval(output, scope)?)),
            }
        }
        Ok(None)
    }
}
fn bind(scope: &mut Scope, values: Scope) -> Vec<(String, Option<Value>)> {
    values
        .into_iter()
        .map(|(k, v)| {
            let prev = scope.insert(k.clone(), v);
            (k, prev)
        })
        .collect()
}
fn unbind(scope: &mut Scope, prev: Vec<(String, Option<Value>)>) {
    for (k, old) in prev {
        if let Some(v) = old {
            scope.insert(k, v);
        } else {
            scope.remove(&k);
        }
    }
}
