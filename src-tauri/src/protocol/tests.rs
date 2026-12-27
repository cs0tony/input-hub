use super::*;
use serde_json::json;

fn definition() -> Value {
    json!({
        "transport":{"kind":"output","reportId":4,"size":8},
        "commands":{"pack":{
            "fields":{"0":97,"1":["u16be","$index"],"3":"$part"},
            "checksum":{"algorithm":"sum8Complement","start":0,"endExclusive":7,"target":7,"includeReportId":true}
        }},
        "operations":{
            "write":[
                {"forEach":["chunks","$buffer",4],"as":"part","do":[{"send":"pack"}]},
                {"return":"$index"}
            ]
        }
    })
}

#[test]
fn validates_operators_bounds_references_and_cycles() {
    let source = definition();
    for (path, value) in [
        ("/transport/size", json!(4097)),
        ("/commands/pack/fields", json!({"7":[1,2]})),
        ("/commands/pack/fields", json!({"2":[5,6],"3":7})),
        ("/commands/pack/fields", json!({"2":["$x",256]})),
        ("/commands/pack/fields", json!({"4":["u32le","$x"]})),
        ("/commands/pack/fields", json!({"2":["u16be","$x"],"3":7})),
        ("/commands/pack/fields", json!({"1":[]})),
        ("/commands/pack/checksum/target", json!(1)),
        ("/commands/pack/checksum/target", json!(2)),
        ("/operations/write", json!([{"send":"absent"}])),
        ("/operations/write", json!([{"return":["bitAnd"]}])),
        ("/operations/write", json!([{"call":"write"}])),
        ("/operations/write", json!([{"return":["eval","bad"]}])),
        ("/operations/write", json!([{"delayMs":90000}])),
    ] {
        let mut def = source.clone();
        *def.pointer_mut(path).unwrap() = value;
        assert!(Program::parse(&def).is_err(), "{path}");
    }
    let mut def = definition();
    let mut body = json!({"return":true});
    for _ in 0..35 {
        body = json!({"if":true,"then":[body]});
    }
    def["operations"]["deep"] = json!([body]);
    assert!(Program::parse(&def).is_err());
}

#[test]
fn chunks_checksum_padding_and_parent_scope() {
    let program = Program::parse(&definition()).unwrap();
    let mut link = Mock::default();
    let result = program
        .run_mock(
            &mut link,
            "write",
            json!({"index":19,"buffer":[1,2,3,4,255]}),
        )
        .unwrap();
    assert_eq!(result, 19);
    assert_eq!(
        link.tx,
        [
            vec![4, 97, 0, 0, 1, 2, 3, 4, 144],
            vec![4, 97, 0, 1, 255, 0, 0, 0, 154]
        ]
    );
}

#[test]
fn runtime_bounds_are_checked_before_io() {
    let mut def = definition();
    def["operations"]["bad"] = json!([{"send":"pack"}]);
    def["operations"]["_private"] = json!([{"return":1}]);
    let program = Program::parse(&def).unwrap();
    let mut link = Mock::default();
    for args in [
        json!({"index":1,"part":[1,2,3,4,5]}),
        json!({"index":-1,"part":[1]}),
        json!({"index":1,"part":[256]}),
        json!({"state":{},"index":1,"part":[1]}),
    ] {
        assert!(program.run_mock(&mut link, "bad", args).is_err());
    }
    assert!(program
        .run_mock(&mut link, "_private", Value::Null)
        .is_err());
    assert!(link.tx.is_empty());
}

fn response_program(mode: &str) -> Value {
    json!({
        "transport":{"kind":"output","reportId":2,"size":10},
        "commands":{"get":{"fields":{"0":142},"response":{"mode":mode,"when":["eq","$rx.0","$tx.0"],"maxAttempts":3}}},
        "operations":{"read":[{"send":"get"},{"return":"$rx"}]},
        "events":[{"when":["eq","$rx.0",254],"value":{"sample":"$rx.1"},"cache":{"last":"$rx.1"}}]
    })
}

#[test]
fn filters_reports_and_retries_without_replaying_events() {
    let program = Program::parse(&response_program("match")).unwrap();
    let mut link = Mock::default();
    link.rx
        .extend([vec![1, 142], vec![2, 254, 7], vec![2, 142, 1]]);
    assert_eq!(
        program.run_mock(&mut link, "read", Value::Null).unwrap(),
        json!([142, 1])
    );
    assert_eq!(link.state.take_events(), [json!({"sample":7})]);
    assert!(link.state.take_events().is_empty());
    assert_eq!(link.state.cache["last"], 7);
    assert_eq!(link.tx.len(), 1);
    assert!(program.run_mock(&mut link, "read", Value::Null).is_err());
    assert_eq!(link.tx.len(), 4);
    let optional = Program::parse(&response_program("optional")).unwrap();
    assert_eq!(
        optional.run_mock(&mut link, "read", Value::Null).unwrap(),
        Value::Null
    );
    assert_eq!(link.tx.len(), 5);
}

#[test]
fn unordered_duplicate_and_short_pages() {
    let mut def = response_program("collect");
    def["commands"]["get"]["response"]["collect"] = json!({
        "pageOffset":1,"lengthOffset":3,"dataOffset":4,"pageSize":4,"total":7
    });
    let p = Program::parse(&def).unwrap();
    let mut link = Mock::default();
    let second = vec![2, 142, 0, 1, 3, 5, 6, 7];
    link.rx.extend([
        second.clone(),
        second.clone(),
        vec![2, 142, 0, 0, 4, 1, 2, 3, 4],
    ]);
    assert_eq!(
        p.run_mock(&mut link, "read", Value::Null).unwrap(),
        json!([1, 2, 3, 4, 5, 6, 7])
    );
    link.rx.extend([second, vec![2, 142, 0, 0, 2, 1, 2]]);
    assert!(p.run_mock(&mut link, "read", Value::Null).is_err());
    link.rx.extend([
        vec![2, 142, 0, 0, 4, 1, 2, 3, 4],
        vec![2, 142, 0, 1, 4, 5, 6, 7, 8],
    ]);
    assert!(p.run_mock(&mut link, "read", Value::Null).is_err());
    for (field, value) in [
        ("lengthOffset", 2),
        ("dataOffset", 3),
        ("pageSize", 0),
        ("pageOffset", 9),
    ] {
        let mut bad = def.clone();
        bad["commands"]["get"]["response"]["collect"][field] = json!(value);
        assert!(Program::parse(&bad).is_err());
    }
}

#[test]
fn report_id_handling_and_match_priority() {
    let mut def = response_program("match");
    def["transport"]["reportId"] = json!(0);
    def["transport"]["readId"] = json!("auto");
    def["events"][0]["when"] = json!(["eq", "$rx.0", 142]);
    def["commands"]["get"]["response"]["matchFirst"] = json!(true);
    let p = Program::parse(&def).unwrap();
    let mut link = Mock::default();
    for packet in [vec![142, 7], vec![0, 142, 7]] {
        link.rx.push_back(packet);
        assert_eq!(
            p.run_mock(&mut link, "read", Value::Null).unwrap(),
            json!([142, 7])
        );
        assert!(link.state.take_events().is_empty());
        assert_eq!(link.tx.last().unwrap()[0], 0);
    }
}

#[test]
fn retry_schedule_handles_link_errors_and_keeps_optional_errors_visible() {
    use std::cell::RefCell;
    #[derive(Default)]
    struct Flaky {
        writes: usize,
        reads: usize,
        waits: RefCell<Vec<u128>>,
    }
    impl Link for Flaky {
        fn send(&mut self, _: &Transport, _: &[u8]) -> Result<()> {
            self.writes += 1;
            if self.writes == 1 {
                return Err("send failed".into());
            }
            Ok(())
        }
        fn recv(&mut self, _: &Transport, _: i32) -> Result<Option<Vec<u8>>> {
            self.reads += 1;
            if self.reads < 3 {
                return Err("read failed".into());
            }
            Ok(Some(vec![2, 142]))
        }
        fn sleep(&self, d: Duration) {
            if !d.is_zero() {
                self.waits.borrow_mut().push(d.as_millis());
            }
        }
    }
    let mut def = response_program("optional");
    def["commands"]["get"]["retryMs"] = json!([5]);
    def["commands"]["get"]["response"]["retryIntervalsMs"] = json!([11, 17]);
    let p = Program::parse(&def).unwrap();
    let mut link = Flaky::default();
    let result = p
        .execute(&mut link, &mut Runtime::default(), "read", Value::Null)
        .unwrap();
    assert_eq!(result, json!([142]));
    assert_eq!(link.writes, 4);
    assert_eq!(*link.waits.borrow(), [5, 11, 17]);

    for delays in [json!([1]), json!([1, 5001]), json!([1, 2, 3])] {
        def["commands"]["get"]["response"]["retryIntervalsMs"] = delays;
        assert!(Program::parse(&def).is_err());
    }
    def["commands"]["get"]["response"]["retryIntervalsMs"] = json!([]);
    def["commands"]["get"]["response"]["maxAttempts"] = json!(1);
    let p = Program::parse(&def).unwrap();
    let err = p
        .execute(
            &mut Flaky::default(),
            &mut Runtime::default(),
            "read",
            Value::Null,
        )
        .unwrap_err();
    assert!(err.contains("read failed"));
}

#[test]
fn loop_size_and_nested_results_are_bounded() {
    for body in [
        json!({"forEach":["range",1025],"as":"x","do":[]}),
        json!({"forEach":["range",1024],"as":"x","do":[{"set":"v","value":["$v"]}]}),
        json!({"set":"v","value":["repeat",["repeat",1,5000],5000]}),
        json!({"set":"v","value":["div",1,0]}),
        json!({"set":"v","value":["shl",1,70]}),
        json!({"set":"v","value":["shl",2,62]}),
    ] {
        let mut def = definition();
        def["operations"]["bad"] = json!([body]);
        let program = Program::parse(&def).unwrap();
        assert!(program
            .run_mock(&mut Mock::default(), "bad", Value::Null)
            .is_err());
    }
}
