use super::*;
use std::{fs, path::Path};

// Load separate packages through the normal startup path. Only the transport
// response is simulated; apart from the opt-in test at the end, nothing here
// depends on which HID devices are present.
fn registry(models: &[Value]) -> Registry {
    let root = std::env::temp_dir().join(crate::profiles_store::uuid_v4());
    let example = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example");
    for (i, fields) in models.iter().enumerate() {
        let id = format!("example.model-{i}");
        let dir = root.join(&id);
        fs::create_dir_all(&dir).unwrap();
        for file in [
            "features.json",
            "defaults.json",
            "layout.json",
            "catalog.json",
        ] {
            fs::copy(example.join(file), dir.join(file)).unwrap();
        }
        let read = |file: &str| -> Value {
            serde_json::from_slice(&fs::read(example.join(file)).unwrap()).unwrap()
        };
        let mut manifest = read("manifest.json");
        manifest["id"] = json!(id);
        let mut device = read("device.json");
        device
            .as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        let mut protocol = read("wire.json");
        protocol["operations"]["status"] = json!([{"return":{"product":"demo"}}]);
        if let Some(report) = device.as_object_mut().unwrap().remove("testReport") {
            protocol["transport"]["reportId"] = report;
        }
        for (filename, value) in [
            ("manifest.json", &manifest),
            ("device.json", &device),
            (device["protocol"].as_str().unwrap(), &protocol),
        ] {
            fs::write(dir.join(filename), serde_json::to_vec(value).unwrap()).unwrap();
        }
    }
    let registry = Registry::open(root.clone()).unwrap();
    fs::remove_dir_all(root).unwrap();
    registry
}

#[test]
fn receiver_name_is_required_even_with_one_plugin() {
    let a = json!({"productNameMatch":"Alpha"});
    let b = json!({"productNameMatch":"Beta"});
    let one = registry(std::slice::from_ref(&a));
    assert!(select(&one, 65535, 65535, "alpha receiver").is_some());
    assert!(select(&one, 65535, 65535, "Beta").is_none());
    assert!(select(&one, 65535, 65535, "").is_none());

    let both = registry(&[a, b]);
    let owner = |name| {
        select(&both, 65535, 65535, name)
            .unwrap()
            .profile
            .plugin_id
            .as_str()
    };
    assert_eq!(owner("USB ALPHA"), "example.model-0");
    assert_eq!(owner("USB BETA"), "example.model-1");
    assert!(select(&both, 65535, 65535, "Alpha Beta").is_none());
    assert!(select(&both, 65535, 65535, "Unknown").is_none());
}

#[test]
fn display_only_devices_can_still_match_by_name_or_identifier() {
    let r = registry(&[json!({"configurable":false,"productNameMatch":"Alpha"})]);
    for m in [select(&r, 65535, 65535, ""), select(&r, 1, 2, "Alpha")] {
        assert!(m.unwrap().protocol.is_none());
    }
}

#[test]
fn handshake_can_select_a_different_plugin_with_the_same_wire_definition() {
    let a = json!({"productNameMatch":"Alpha","products":["A"]});
    let b = json!({"productNameMatch":"Beta","products":["B","B2"],"protocol":"other.json"});
    let one = registry(std::slice::from_ref(&a));
    let first = select(&one, 65535, 65535, "generic").unwrap();
    assert!(resolve_product(&one, first, &json!({"product":"B"})).is_err());

    let both = registry(&[a, b]);
    let first = select(&both, 65535, 65535, "generic").unwrap();
    let owner = resolve_product(&both, first, &json!({"product":"B2"})).unwrap();
    assert_eq!(owner.profile.id, "example.model-1:demo");
    assert!(owner.profile.layout.starts_with("example.model-1:"));
    assert!(resolve_product(&both, first, &json!({})).is_err());
    assert!(resolve_product(&both, first, &json!({"product":"unknown"})).is_err());
}

#[test]
fn same_filename_cannot_authorize_different_commands_or_interfaces() {
    for different in [
        json!({"testReport":9}),
        json!({"usage":7}),
        json!({"usagePage":16}),
        json!({"inputReportId":9}),
        json!({"outputReportId":9}),
        json!({"featureReportId":6}),
        json!({"connection":"dongle"}),
    ] {
        let mut b = json!({"productNameMatch":"Beta","products":["B"]});
        b.as_object_mut()
            .unwrap()
            .extend(different.as_object().unwrap().clone());
        let r = registry(&[json!({"productNameMatch":"Alpha","products":["A"]}), b]);
        assert_eq!(r.models().count(), 2);
        assert!(select(&r, 65535, 65535, "generic").is_none());
        let first = select(&r, 65535, 65535, "Alpha").unwrap();
        assert!(resolve_product(&r, first, &json!({"product":"B"})).is_err());
    }
}

#[test]
fn two_identical_keyboards_keep_distinct_paths_even_with_empty_serials() {
    let r = registry(&[json!({})]);
    let p = &r.models().next().unwrap().profile;
    let rows = [
        ("a-config", (1, 128), ""),
        ("a-typing", (1, 6), ""),
        ("b-config", (0xff00, 1), ""),
        ("a-config", (0xff00, 1), ""),
        ("a-config", (0xff00, 1), ""),
        ("", (0xff00, 1), ""),
    ];
    let matching = |path| {
        group_paths(rows.into_iter(), path)
            .into_iter()
            .filter_map(|(path, (_, c))| c.matching_usage(p).map(|pair| (path, pair)))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        matching(None),
        [("a-config", (0xff00, 1)), ("b-config", (0xff00, 1))]
    );
    assert_eq!(matching(Some("b-config")), [("b-config", (0xff00, 1))]);
    assert!(matching(Some("a-typing")).is_empty());
    assert!(matching(Some("removed")).is_empty());
}

#[test]
fn usage_is_a_pair_and_zero_is_not_a_wildcard() {
    let r = registry(&[json!({"usagePage":1,"usage":0})]);
    let p = &r.models().next().unwrap().profile;
    let mut c = Collections::default();
    c.usages.extend([(1, 6), (0xff00, 0)]);
    assert_eq!(c.matching_usage(p), None);
    c.usages.insert((1, 0));
    assert_eq!(c.matching_usage(p), Some((1, 0)));
}

#[test]
fn nested_usage_and_feature_are_required_on_the_same_interface() {
    let r = registry(&[json!({"featureReportId":6})]);
    let p = &r.models().next().unwrap().profile;
    let mut bytes = vec![
        0x05, 1, 0x09, 128, 0xa1, 1, // System Control
        0xa4, 0x06, 0x00, 0xff, 0x09, 1, 0xa1, 1, // Push, nested vendor usage
        0x85, 3, 0x81, 2, 0x85, 5, 0xb1, 2, 0xc0, 0xb4, 0xc0,
    ];
    assert_eq!(Collections::parse(&bytes).unwrap().matching_usage(p), None);
    bytes.extend([0x0b, 1, 0, 0, 0xff, 0xa1, 1, 0x85, 6, 0xb1, 2, 0xc0]);
    assert_eq!(
        Collections::parse(&bytes).unwrap().matching_usage(p),
        Some((0xff00, 1))
    );
    // A vendor usage on a data field does not count as a collection.
    let field = [
        0x05, 1, 0x09, 6, 0xa1, 1, 0x06, 0, 0xff, 0x09, 1, 0x85, 6, 0xb1, 2, 0xc0,
    ];
    assert_eq!(Collections::parse(&field).unwrap().matching_usage(p), None);
}

#[test]
fn report_filters_check_both_directions_across_collections() {
    let r =
        registry(&[json!({"usagePage":null,"usage":null,"inputReportId":9,"outputReportId":9})]);
    let p = &r.models().next().unwrap().profile;
    let mut bytes = vec![0x05, 1, 0x09, 2, 0xa1, 1, 0x85, 9, 0x81, 2, 0xc0];
    assert!(Collections::parse(&bytes)
        .unwrap()
        .matching_usage(p)
        .is_none());
    bytes.extend([0x09, 3, 0xa1, 1, 0x91, 2, 0xc0]);
    assert!(Collections::parse(&bytes)
        .unwrap()
        .matching_usage(p)
        .is_some());
}

#[test]
fn malformed_descriptor_does_not_authorize_partial_results() {
    for bytes in [
        vec![0x05],
        vec![0xa1, 1],
        vec![0xc0],
        vec![0xb4],
        vec![0xfe, 2, 3, 4],
    ] {
        assert!(Collections::parse(&bytes).is_none());
    }
}

#[test]
fn duplicate_handshake_products_conflict_despite_distinct_name_hints() {
    let r = registry(&[
        json!({"productNameMatch":"Alpha","products":["shared"]}),
        json!({"productNameMatch":"Beta","products":["shared"]}),
    ]);
    assert_eq!(r.models().count(), 1);
}

// Opt in separately so --include-ignored with offline fixtures remains offline.
#[test]
#[ignore = "Set INPUT_HUB_PLUGIN and INPUT_HUB_ATTACHED_MODEL for one attached keyboard"]
fn attached_keyboard_scan() {
    let Ok(model) = std::env::var("INPUT_HUB_ATTACHED_MODEL") else {
        return;
    };
    let src = std::env::var_os("INPUT_HUB_PLUGIN").unwrap();
    let root = std::env::temp_dir().join(crate::profiles_store::uuid_v4());
    let mut registry = Registry::open(root.clone()).unwrap();
    let installed = registry.install(Path::new(&src), false);
    fs::remove_dir_all(root).unwrap();
    installed.unwrap();
    let hid = HidContext::start();
    let cards = scan(&hid, &registry).unwrap();
    let devices: Vec<_> = cards
        .iter()
        .filter(|c| c.profile.model_id == model)
        .collect();
    assert_eq!(devices.len(), 1);
    let card = devices[0];
    let path = card.info["path"].as_str().unwrap();
    let enumerated = hid.devices().unwrap();
    let selected = interfaces(&hid, &enumerated, &registry, Some(path));
    assert_eq!(selected.len(), 1);
    assert_eq!(selected[0].model.profile.id, card.profile.id);
    assert_eq!(selected[0].device.path().to_str().unwrap(), path);
    println!(
        "{}: {} cards in total, selected usage {:?}, interface {}",
        card.profile.id,
        cards.len(),
        selected[0].usage,
        card.info["interfaceNumber"]
    );
}
