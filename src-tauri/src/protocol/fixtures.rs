//! Replay a plugin author's test vectors through the real interpreter without
//! enumerating devices. Vectors contain hidapi buffers, including report IDs.
use super::{Mock, Program};
use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, env, fs, path::PathBuf};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vector {
    name: String,
    protocol: PathBuf,
    session: Option<String>,
    operation: String,
    #[serde(default)]
    args: Value,
    #[serde(default)]
    rx: Vec<Vec<u8>>,
    tx: Vec<Vec<u8>>,
    #[serde(default)]
    result: Value,
    #[serde(default)]
    error: Option<String>,
}

#[test]
#[ignore = "set INPUT_HUB_FIXTURES to an absolute path to a JSON vector file"]
fn plugin_packets() {
    let file =
        PathBuf::from(env::var_os("INPUT_HUB_FIXTURES").expect("missing INPUT_HUB_FIXTURES path"));
    let cases: Vec<Vector> = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert!(!cases.is_empty(), "empty packet test suite");
    let mut programs = HashMap::new();
    let mut sessions = HashMap::new();
    let mut failures = Vec::new();
    let count = cases.len();
    for case in cases {
        let name = case.name;
        let path = file.parent().unwrap().join(&case.protocol);
        let program = programs.entry(path.clone()).or_insert_with(|| {
            let document = fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            Program::parse(&serde_json::from_slice(&document).unwrap())
                .unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        });
        let session = case.session.map(|id| (path, id));
        let mut link = Mock {
            rx: case.rx.into(),
            state: session
                .as_ref()
                .and_then(|key| sessions.remove(key))
                .unwrap_or_default(),
            ..Default::default()
        };
        let result = program.run_mock(&mut link, &case.operation, case.args);
        if let Some(key) = session {
            sessions.insert(key, link.state);
        }
        match (result, case.error) {
            (Ok(value), None) if value == case.result => {}
            (Err(message), Some(expected)) if message.contains(&expected) => {}
            (outcome, error) => failures.push(format!(
                "{name}: expected result {:?} / error {error:?}, got {outcome:?}",
                case.result
            )),
        }
        if link.tx.len() != case.tx.len() {
            failures.push(format!(
                "{name}: sent {} reports, expected {}",
                link.tx.len(),
                case.tx.len()
            ));
        }
        for (i, (actual, expected)) in link.tx.iter().zip(&case.tx).enumerate() {
            if actual != expected {
                failures.push(format!(
                    "{name}: report {i}, sent {actual:?}, expected {expected:?}"
                ));
                break;
            }
        }
        if !link.rx.is_empty() {
            failures.push(format!(
                "{name}: {} input reports not consumed",
                link.rx.len()
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    eprintln!(
        "Verified {count} packet vectors across {} protocols",
        programs.len()
    );
}
