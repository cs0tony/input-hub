//! Validate the data consumed by the built-in keyboard editors before a package
//! can become active. Sizes here are bytes, offsets are relative to one record.
use serde_json::{Map, Value};
use std::collections::BTreeSet;

type Result<T = ()> = std::result::Result<T, String>;

fn invalid(name: &str) -> String {
    format!("Invalid or missing plugin field: {name}")
}
fn check(valid: bool, name: &str) -> Result {
    if valid {
        Ok(())
    } else {
        Err(invalid(name))
    }
}
fn int(v: &Value, lo: usize, hi: usize, name: &str) -> Result<usize> {
    v.as_u64()
        .and_then(|v| usize::try_from(v).ok())
        .filter(|n| (lo..=hi).contains(n))
        .ok_or_else(|| invalid(name))
}
fn number(v: &Value, name: &str) -> Result<f64> {
    v[name]
        .as_f64()
        .filter(|v| (0.0..=65536.0).contains(v))
        .ok_or_else(|| invalid(name))
}
fn text<'a>(v: &'a Value, name: &str) -> Result<&'a str> {
    v.as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 1024)
        .ok_or_else(|| invalid(name))
}
fn array<'a>(v: &'a Value, lo: usize, hi: usize, name: &str) -> Result<&'a [Value]> {
    v.as_array()
        .map(Vec::as_slice)
        .filter(|a| (lo..=hi).contains(&a.len()))
        .ok_or_else(|| invalid(name))
}
fn object<'a>(v: &'a Value, name: &str) -> Result<&'a Map<String, Value>> {
    v.as_object().ok_or_else(|| invalid(name))
}
fn names<'a>(v: &'a Value, lo: usize, hi: usize, name: &str) -> Result<BTreeSet<&'a str>> {
    let mut names = BTreeSet::new();
    for item in array(v, lo, hi, name)? {
        check(names.insert(text(item, name)?), name)?;
    }
    Ok(names)
}
fn bytes(v: &Value, lo: usize, hi: usize, name: &str) -> Result<Vec<usize>> {
    array(v, lo, hi, name)?
        .iter()
        .map(|b| int(b, 0, 255, name))
        .collect()
}
fn offsets(v: &Value, size: usize, fields: &[(&str, usize)]) -> Result {
    let mut taken = BTreeSet::new();
    for &(name, width) in fields {
        let start = int(&v[name], 0, size, name)?;
        check(
            start + width <= size && (start..start + width).all(|i| taken.insert(i)),
            name,
        )?;
    }
    Ok(())
}

pub(super) fn capabilities(c: &Value, layout: &Value, catalog: Option<&Value>) -> Result {
    let k = &c["keymap"];
    let strategy = text(&k["strategy"], "keymap.strategy")?;
    check(
        matches!(
            strategy,
            "wholeLayer" | "singleEntry" | "pagedLayer" | "positions"
        ),
        "keymap.strategy",
    )?;
    let systems = names(&k["systems"], 1, 8, "keymap.systems")?;
    let layers = names(&k["layers"], 1, 32, "keymap.layers")?;
    let size = int(&k["layerBytes"], 1, 65536, "keymap.layerBytes")?;
    let width = int(&k["entrySize"], 1, 16, "keymap.entrySize")?;
    let entries = match k.get("entries") {
        Some(n) => int(n, 1, size / width, "keymap.entries")?,
        None if strategy == "singleEntry" => return Err(invalid("keymap.entries")),
        None => size / width,
    };
    if strategy == "singleEntry" || k.get("slotStride").is_some() {
        let min = if strategy == "singleEntry" {
            layers.len()
        } else {
            1
        };
        int(&k["slotStride"], min, 65536, "keymap.slotStride")?;
    }
    if strategy == "wholeLayer" {
        check(width <= 4, "whole layer action width")?;
    }
    let p = &c["profile"];
    check(
        matches!(p["initialKeymap"].as_str(), Some("device" | "defaults"))
            && p["apply"].is_boolean(),
        "profile",
    )?;
    // Whole-layer preset writes rely on an immutable initial table. Position
    // readers cannot apply a keymap because no encoder is registered for them.
    if p["apply"] == true {
        check(
            (p["initialKeymap"] == "defaults") == (strategy == "wholeLayer")
                && strategy != "positions",
            "profile.apply",
        )?;
    }
    if c["slotNames"] == true {
        int(&c["slotNameBytes"], 1, 4096, "slotNameBytes")?;
    }
    let profile_size = match c.get("profileBytes") {
        None => 0,
        Some(n) => int(n, 0, 65536, "profileBytes")?,
    };
    let key_count = validate_layout(layout, entries, layers.len(), catalog)?;
    if let Some(value) = c["lighting"].get("profileBytes") {
        int(value, profile_size, profile_size, "lighting.profileBytes")?;
    }
    if let Some(catalog) = catalog {
        validate_catalog(catalog, width, layers.len(), profile_size)?;
    }
    settings(c, profile_size)?;
    if let Some(l) = c.get("lighting") {
        lighting(l, key_count, profile_size)?;
    }
    if let Some(t) = c.get("trigger") {
        trigger(t, key_count)?;
    }
    if let Some(m) = c.get("macros") {
        macros(m)?;
    }
    if let Some(e) = c.get("exchange") {
        check(
            e["format"] == "indexedBytes" && profile_size > 0,
            "exchange.format",
        )?;
        text(&e["name"], "exchange.name")?;
        int(&c["lighting"]["effectBytes"], 1, 65536, "exchange lighting")?;
        let colors = int(&c["lighting"]["count"], 1, 65536, "exchange colors")? * 3;
        let ext = text(&e["extension"], "exchange.extension")?;
        check(
            ext.len() <= 16 && ext.bytes().all(|b| b.is_ascii_alphanumeric()),
            "exchange.extension",
        )?;
        int(&e["layerPadding"], size, 65536, "exchange.layerPadding")?;
        int(&e["colorPadding"], colors, 65536, "exchange.colorPadding")?;
        let mut used = BTreeSet::from([
            "name",
            "index",
            "isDefault",
            "__proto__",
            "constructor",
            "prototype",
        ]);
        for key in ["profileBytes", "ledEffect", "ledColors", "layers"] {
            let name = text(&e["fields"][key], "exchange.fields")?;
            check(super::id_ok(name) && used.insert(name), "exchange.fields")?;
        }
    }
    check(
        size * layers.len() * systems.len() <= 4 * 1024 * 1024,
        "profile size",
    )
}

fn validate_layout(
    layout: &Value,
    entries: usize,
    layers: usize,
    catalog: Option<&Value>,
) -> Result<usize> {
    for key in ["widthUnits", "heightUnits"] {
        check(number(layout, key)? > 0., key)?;
    }
    if let Some(bg) = layout.get("bg") {
        for key in ["width", "height"] {
            check(number(bg, key)? > 0., key)?;
        }
    }
    let mut indices = BTreeSet::new();
    let keys = array(&layout["keys"], 1, 1024, "layout.keys")?;
    for key in keys {
        let index = int(&key["index"], 0, 65535, "key.index")?;
        check(index < entries && indices.insert(index), "layout key index")?;
        text(&key["name"], "layout key name")?;
        for prop in ["x", "y", "w", "h"] {
            let value = number(key, prop)?;
            check(value > 0. || matches!(prop, "x" | "y"), prop)?;
        }
    }
    if let Some(effects) = layout.get("effects") {
        for effect in array(effects, 1, 256, "layout.effects")? {
            int(&effect["value"], 0, 255, "layout.effects.value")?;
            text(&effect["name"], "layout.effects.name")?;
        }
    }
    if let Some(resolve) = layout.get("resolve") {
        int(&resolve["layer"], 0, layers - 1, "layout.resolve.layer")?;
        check(
            catalog.is_some_and(|v| v["actions"]["normal"].is_array()),
            "layout.resolve catalog",
        )?;
        for key in keys {
            int(&key["hidCode"], 1, 65535, "key.hidCode")?;
        }
        int(&resolve["entries"], 1, entries, "layout.resolve.entries")
    } else {
        Ok(indices.last().copied().unwrap_or(0) + 1)
    }
}

fn validate_catalog(c: &Value, width: usize, layers: usize, profile_size: usize) -> Result {
    let template = |v: &Value| -> Result {
        for item in array(v, width, width, "key action template")? {
            if let Some(name) = item.as_str() {
                check(
                    matches!(
                        name,
                        "usage"
                            | "modifiers"
                            | "physicalUsage"
                            | "macroIndex"
                            | "slot"
                            | "mode"
                            | "count"
                            | "modeOrCount"
                            | "*"
                    ),
                    "key action field",
                )?;
            } else {
                int(item, 0, 255, "key action byte")?;
            }
        }
        Ok(())
    };
    for (kind, row) in object(&c["actions"], "catalog.actions")? {
        check(
            matches!(kind.as_str(), "normal" | "macro" | "combo" | "fn" | "none"),
            "catalog action kind",
        )?;
        template(row)?;
        if kind == "normal" {
            check(
                row.as_array().is_some_and(|r| {
                    r.iter()
                        .all(|b| b.is_number() || matches!(b.as_str(), Some("usage" | "modifiers")))
                }),
                "normal key action",
            )?;
        }
    }
    if let Some(aliases) = c.get("usageAliases") {
        for row in array(aliases, 0, 256, "catalog.usageAliases")? {
            template(row)?;
        }
    }
    if let Some(mapping) = c.get("usageMap") {
        let map = object(mapping, "catalog.usageMap")?;
        check(map.len() <= 1024, "catalog.usageMap")?;
        for (usage, row) in map {
            check(usage.parse::<u16>().is_ok(), "catalog usage")?;
            bytes(row, width, width, "catalog.usageMap")?;
        }
    }
    if let Some(modes) = c.get("modes") {
        for mode in array(modes, 1, 256, "catalog.modes")? {
            int(&mode["value"], 0, 255, "mode.value")?;
            text(&mode["label"], "mode.label")?;
        }
    }
    if let Some(tap) = c.get("tap") {
        offsets(tap, profile_size, &[("field", 1)])?;
        let shift = int(&tap["delayShift"], 1, 7, "tap.delayShift")?;
        int(&tap["enable"], 0, (1 << shift) - 1, "tap.enable")?;
        int(&tap["layer"], 0, layers - 1, "tap.layer")?;
        int(&tap["maxDelay"], 1, 255 >> shift, "tap.maxDelay")?;
    }
    let validate_keys = |v: &Value| -> Result {
        check(width <= 4, "raw action width")?;
        for key in array(v, 0, 4096, "catalog keys")? {
            text(&key["name"], "key name")?;
            check(key["label"].is_string(), "key label")?;
            int(
                &key["raw"],
                0,
                (u32::MAX >> (32 - 8 * width)) as usize,
                "raw action",
            )?;
        }
        Ok(())
    };
    if let Some(keys) = c.get("keys") {
        validate_keys(keys)?;
    }
    if let Some(categories) = c.get("categories") {
        for keys in object(categories, "catalog.categories")?.values() {
            validate_keys(keys)?;
        }
    }
    if let Some(icons) = c.get("icons") {
        for icon in object(icons, "catalog.icons")?.values() {
            for name in array(&icon["icons"], 1, 32, "key icons")? {
                text(name, "key icon")?;
            }
        }
    }
    if let Some(icons) = c.get("modifierIcons") {
        for icon in array(icons, 0, 256, "modifier icons")? {
            let spec = array(icon, 2, 2, "modifier icon")?;
            int(&spec[0], 1, 255, "modifier mask")?;
            text(&spec[1], "modifier icon name")?;
        }
    }
    for menu in ["mediaMenu", "shortcutMenu", "hiddenMac", "hiddenWindows"] {
        if let Some(items) = c.get(menu) {
            let keys = array(&c["keys"], 1, 4096, "catalog.keys")?;
            let available: BTreeSet<_> = keys.iter().filter_map(|k| k["name"].as_str()).collect();
            check(names(items, 0, 4096, menu)?.is_subset(&available), menu)?;
        }
    }
    Ok(())
}

fn settings(c: &Value, size: usize) -> Result {
    let list = names(&c["settings"], 0, 64, "settings")?;
    let fields = &c["fields"];
    if !fields.is_null() {
        for (name, v) in object(fields, "fields")? {
            check(int(v, 0, 65535, name)? < size, name)?;
        }
    }
    for &key in &list {
        let field = match key {
            "osMode" | "reportRate" | "winLock" | "keyLock" | "debounce" | "neverSleeps" => key,
            "sleep" => "sleepUnits",
            "webKey" | "reboot" | "factoryReset" | "enterBoot" => continue,
            _ => return Err(invalid(key)),
        };
        check(fields.get(field).is_some(), field)?;
    }
    if list.contains("reportRate") {
        for n in array(&c["reportRates"], 1, 256, "reportRates")? {
            int(n, 1, 65535, "report rate")?;
        }
    }
    if list.contains("debounce") {
        let d = &c["debounce"];
        let min = int(&d["min"], 0, 254, "debounce.min")?;
        let max = int(&d["max"], min + 1, 255, "debounce.max")?;
        int(&d["step"], 1, max - min, "debounce.step")?;
        int(&d["threshold"], min, max, "debounce.threshold")?;
    }
    if list.contains("sleep") || list.contains("neverSleeps") {
        let s = &c["sleep"];
        let units = int(&s["unitSeconds"], 1, 86400, "sleep.unitSeconds")?;
        check(
            matches!(s["storage"].as_str(), Some("page" | "field" | "level")),
            "sleep.storage",
        )?;
        if s.get("options").is_some() || s["storage"] == "level" {
            bytes(&s["options"], 1, 256, "sleep.options")?;
        } else {
            let min = number(s, "minMinutes")?;
            let max = number(s, "maxMinutes")?;
            let step = number(s, "stepMinutes")?;
            check(
                min < max && step > 0. && step <= max - min && max * 60. <= 255. * units as f64,
                "sleep range",
            )?;
        }
    }
    Ok(())
}

fn lighting(l: &Value, keys: usize, profile_size: usize) -> Result {
    int(&l["count"], keys, 65536, "lighting.count")?;
    check(
        matches!(l["layout"].as_str(), Some("planar" | "interleaved")),
        "lighting.layout",
    )?;
    let fields = &l["fields"];
    let modes = bytes(&l["effects"], 1, 256, "lighting.effects")?;
    int(&l["customMode"], 0, 255, "lighting.customMode")?;
    for field in ["brightness", "speed"] {
        let min = int(&l[field]["min"], 0, 254, field)?;
        int(&l[field]["max"], min + 1, 255, field)?;
    }
    for field in [
        "hideBrightness",
        "hideSpeed",
        "hideColor",
        "skipColorTable",
        "paintModes",
    ] {
        if let Some(options) = l.get(field) {
            bytes(options, 0, 256, field)?;
        }
    }
    match l["storage"].as_str() {
        Some("profile") => {
            offsets(fields, profile_size, &[("mode", 1), ("selection", 1)])?;
            let base = int(&l["paramsOffset"], 0, profile_size, "paramsOffset")?;
            let stride = int(&l["paramsStride"], 2, profile_size, "paramsStride")?;
            let skip = bytes(&l["skipColorTable"], 0, 256, "skipColorTable")?;
            let size = int(&l["effectBytes"], 3, 65536, "effectBytes")?;
            let effect_stride = int(&l["effectStride"], 3, size, "effectStride")?;
            let shift = int(&l["speedShift"], 1, 7, "speedShift")?;
            int(&l["colorMask"], 0, (1 << shift) - 1, "colorMask")?;
            for mode in modes {
                check(
                    base + mode * stride + 2 <= profile_size,
                    "lighting effect parameters",
                )?;
                check(
                    skip.contains(&mode) || mode * effect_stride + 3 <= size,
                    "lighting effect colors",
                )?;
            }
            for color in array(&l["palette"], 1, 256, "lighting.palette")? {
                let s = text(color, "palette color")?;
                check(
                    s.starts_with('#')
                        && s.len() == 7
                        && s[1..].bytes().all(|b| b.is_ascii_hexdigit()),
                    "palette color",
                )?;
            }
        }
        Some("page" | "zone") => {
            let mut offsets_required = vec![
                ("mode", 1),
                ("brightness", 1),
                ("speed", 1),
                ("direction", 1),
                ("colorMode", 1),
                ("rgb", 3),
            ];
            let limit = if l["storage"] == "zone" {
                offsets_required.extend([("bg", 3), ("power", 1)]);
                if let Some(checks) = l.get("responseFields") {
                    for (offset, value) in object(checks, "lighting.responseFields")? {
                        check(offset.parse::<u16>().is_ok(), "response offset")?;
                        int(value, 0, 255, "response byte")?;
                    }
                }
                65536
            } else {
                profile_size
            };
            offsets(fields, limit, &offsets_required)?;
        }
        _ => return Err(invalid("lighting.storage")),
    }
    if let Some(directions) = l.get("directions") {
        for labels in object(directions, "lighting.directions")?.values() {
            for label in array(labels, 1, 256, "direction labels")? {
                text(label, "direction label")?;
            }
        }
    }
    if let Some(options) = l.get("directionOptions") {
        for choices in object(options, "lighting.directionOptions")?.values() {
            for option in array(choices, 1, 256, "direction options")? {
                int(&option["value"], 0, 255, "direction")?;
                text(&option["key"], "direction label")?;
            }
        }
    }
    if let Some(labels) = l.get("labels") {
        for labels in object(labels, "lighting.labels")?.values() {
            for value in object(labels, "lighting effect names")?.values() {
                text(value, "lighting effect name")?;
            }
        }
    }
    Ok(())
}

fn trigger(t: &Value, keys: usize) -> Result {
    let size = int(&t["size"], 1, 65536, "trigger.size")?;
    let scale = number(t, "scale")?;
    let max = number(t, "max")?;
    let min = number(t, "min")?;
    let step = number(t, "step")?;
    int(&t["enable"], 0, 255, "trigger.enable")?;
    check(
        scale > 0. && min < max && step > 0. && step <= max - min && max * scale <= 65535.,
        "trigger range",
    )?;
    let mut used = BTreeSet::from([0]);
    let stride = match t["strategy"].as_str() {
        Some("records") => {
            let stride = int(&t["stride"], 1, size, "trigger.stride")?;
            check(
                size % stride == 0 && size / stride >= keys,
                "trigger record count",
            )?;
            stride
        }
        Some("bitmap") => {
            let start = int(&t["maskOffset"], 1, size, "trigger.maskOffset")?;
            let columns = int(&t["columns"], 1, size, "trigger.columns")?;
            check(
                start + columns <= size && columns * 8 >= keys,
                "trigger mask",
            )?;
            used.extend(start..start + columns);
            check(t["readOffsets"].is_array(), "trigger.readOffsets")?;
            size
        }
        _ => return Err(invalid("trigger.strategy")),
    };
    for pair in array(&t["values"], 1, stride / 2, "trigger.values")? {
        for offset in array(pair, 2, 2, "trigger value offsets")? {
            check(
                used.insert(int(offset, 0, stride - 1, "trigger offset")?),
                "overlapping trigger fields",
            )?;
        }
    }
    for key in ["maxOffsets", "readOffsets"] {
        if let Some(pair) = t.get(key) {
            let pair = array(pair, 2, 2, key)?;
            check(
                int(&pair[0], 0, 65535, key)? != int(&pair[1], 0, 65535, key)?,
                key,
            )?;
        }
    }
    if let Some(rates) = t.get("pollRates") {
        for (code, hz) in object(rates, "trigger.pollRates")? {
            check(code.parse::<u8>().is_ok(), "poll rate code")?;
            int(hz, 1, 65535, "poll rate")?;
        }
    }
    Ok(())
}

fn macros(m: &Value) -> Result {
    let slots = int(&m["slots"], 1, 256, "macros.slots")?;
    let block = int(&m["blockBytes"], 1, 65536, "macros.blockBytes")?;
    let r = &m["record"];
    let size = int(&r["size"], 1, 64, "record.size")?;
    let key = int(&r["key"], 0, size - 1, "record.key")?;
    let delay = array(&r["delay"], 2, 2, "record.delay")?;
    let start = int(&delay[0], 0, size - 1, "delay offset")?;
    check(
        start + 1 < size
            && key != start
            && key != start + 1
            && matches!(delay[1].as_str(), Some("be" | "le")),
        "record.delay",
    )?;
    int(&r["down"], 0, 1, "record.down")?;
    // The event state, type and optional flags may share bytes, but never bits.
    let mut used = vec![0u8; size];
    used[key] = 255;
    used[start..=start + 1].fill(255);
    for field in ["state", "kind", "last", "delayHigh"] {
        if r.get(field).is_none() && matches!(field, "last" | "delayHigh") {
            continue;
        }
        let bits = array(&r[field], 3, 3, field)?;
        let offset = int(&bits[0], 0, size - 1, field)?;
        let shift = int(&bits[1], 0, 7, field)?;
        let len = int(&bits[2], 1, 8 - shift, field)?;
        let mask = (((1u16 << len) - 1) << shift) as u8;
        check(used[offset] & mask == 0, "overlapping macro record fields")?;
        used[offset] |= mask;
        if field == "kind" {
            if let Some(types) = r.get("types") {
                check(
                    bytes(types, 1, 256, "record.types")?
                        .iter()
                        .all(|n| *n < 1 << len),
                    "record.types",
                )?;
            }
        }
    }
    if let Some(codes) = r.get("mouseCodes") {
        bytes(codes, 1, 256, "record.mouseCodes")?;
    }
    match m["storage"].as_str() {
        Some("global") => {
            let stride = int(&m["directoryStride"], 4, block, "directoryStride")?;
            int(&m["lengthOffset"], 2, stride - 2, "lengthOffset")?;
            check(
                stride * slots <= block && stride + size < block,
                "macro directory size",
            )?;
        }
        Some("directory") => {
            let stride = int(&m["directoryStride"], 2, block, "directoryStride")?;
            let marker = bytes(&m["marker"], 1, block, "marker")?;
            let base = int(
                &m["dataOffset"],
                stride * slots + marker.len(),
                block,
                "dataOffset",
            )?;
            int(&m["emptyOffset"], 0, base - 1, "emptyOffset")?;
            check(
                base + size <= block && r.get("last").is_some(),
                "macro directory records",
            )?;
        }
        Some("slots") => {
            let base = int(&m["dataOffset"], 1, block, "dataOffset")?;
            check(base + size <= block, "macro slot size")?;
            offsets(
                m,
                base,
                &[
                    ("idOffset", 1),
                    ("lengthOffset", 1),
                    ("triggerOffset", 1),
                    ("repeatOffset", 2),
                ],
            )?;
            let max = int(&m["maxTrigger"], 0, 255, "maxTrigger")?;
            int(&m["repeatMode"], 0, max, "repeatMode")?;
            int(&m["duplicateMask"], 0, 255, "duplicateMask")?;
            int(&m["definitions"], slots, 256, "definitions")?;
        }
        _ => return Err(invalid("macros.storage")),
    }
    Ok(())
}

// Derive the mandatory operations from what the enabled editors call. The
// optional requires list can add private dependencies of a particular plugin.
pub(super) fn operations(
    c: &Value,
    layout: &Value,
    catalog: Option<&Value>,
    slots: u8,
    magnetic: bool,
    has: impl Fn(&str) -> bool,
) -> Result {
    let need = |ops: &[&str]| -> Result {
        if let Some(missing) = ops.iter().find(|op| !has(op)) {
            return Err(format!("Missing required operation: {missing}"));
        }
        Ok(())
    };
    if let Some(ops) = c.get("requires") {
        for op in array(ops, 0, 512, "requires")? {
            need(&[text(op, "operation")?])?;
        }
    }
    let k = &c["keymap"];
    let p = &c["profile"];
    let apply = p["apply"] == true;
    let initial = p["initialKeymap"] == "defaults";
    let has_bytes = c["profileBytes"].as_u64().unwrap_or_default() > 0;
    if initial && has_bytes {
        need(&["readProfile"])?;
        if apply {
            need(&["writeProfile"])?;
        }
    }
    if p["initialPage"] == true {
        need(&["readPage"])?;
    }
    if layout.get("resolve").is_some() {
        need(&["readLayerPage"])?;
    }
    if catalog.is_some_and(|v| v.get("tap").is_some()) {
        need(&["writeField"])?;
    }
    if slots > 1 {
        need(&["readSlot"])?;
    }
    if c["slotNames"] == true {
        need(&["readSlotNames", "writeSlot", "writeSlotName"])?;
    }
    match k["strategy"].as_str() {
        Some("wholeLayer") => {
            need(&["writeLayer"])?;
            if !initial {
                need(&["readKeymap"])?;
            }
            if k["systems"].as_array().is_some_and(|a| a.len() > 1) {
                need(&["setOsMode"])?;
            }
        }
        Some("singleEntry") => {
            need(&["readLayerPage", "writeEntry"])?;
            if !initial && has_bytes && apply {
                need(&["writePage"])?;
            }
        }
        Some("pagedLayer") => need(&["readKeymap", "writeKeymap"])?,
        Some("positions") => need(&["readPositions"])?,
        _ => return Err(invalid("keymap.strategy")),
    }
    for option in array(&c["settings"], 0, 64, "settings")? {
        match text(option, "setting")? {
            "sleep" | "neverSleeps" => match c["sleep"]["storage"].as_str() {
                Some("level") => need(&["writeSleep"])?,
                Some("page") => need(&["readPage", "writePage"])?,
                _ => need(&["writeField"])?,
            },
            "osMode" => need(&["setOsMode"])?,
            "webKey" => need(&["writeUrl"])?,
            op @ ("factoryReset" | "enterBoot" | "reboot") => need(&[op])?,
            _ => need(&["writeField"])?,
        }
    }
    if let Some(m) = c.get("macros") {
        if m["storage"] == "global" {
            need(&["readMacroBank", "writeMacroBank"])?;
        } else {
            need(&["readMacroSlot", "writeMacroSlot"])?;
        }
    }
    if let Some(l) = c.get("lighting") {
        match l["storage"].as_str() {
            Some("page") => need(&["readPage", "writePage", "readColorPage", "writeColorPage"])?,
            Some("profile") => {
                need(&[
                    "readLightSettings",
                    "applyLight",
                    "readKeyColors",
                    "writeKeyColors",
                ])?;
                if l.get("effectBytes").is_some() {
                    need(&["readEffectColors"])?;
                    if apply {
                        need(&["writeEffectColors"])?;
                    }
                }
            }
            Some("zone") => {
                need(&["readLight", "writeLight", "readColorArea", "writeColorArea"])?;
                if apply {
                    need(&["initColors"])?;
                }
            }
            _ => return Err(invalid("lighting.storage")),
        }
    }
    if let Some(t) = c.get("trigger").filter(|_| magnetic) {
        if t["strategy"] == "records" {
            need(&["readTriggerPage", "writeTriggerPage"])?;
        } else {
            need(&["readTrigger", "writeTrigger", "resetTrigger"])?;
        }
        if t.get("maxOffsets").is_some() {
            need(&["readTravel"])?;
        }
        if t.get("pollRates").is_some() {
            need(&["readPollRate", "writePollRate"])?;
        }
        match t["calibration"].as_str() {
            Some("startStop") => need(&["startCalibration", "endCalibration"])?,
            Some("mode") => need(&["readAnyCalibration", "setCalibration"])?,
            None => (),
            _ => return Err(invalid("trigger.calibration")),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn keyboard() -> (Value, Value, Value) {
        let capabilities = json!({
            "keymap":{"strategy":"wholeLayer","systems":["default"],"layers":["main"],
                "layerBytes":4,"entrySize":2},
            "settings":[],"profile":{"initialKeymap":"defaults","apply":true}
        });
        let layout = json!({"widthUnits":1,"heightUnits":1,"keys":[
            {"index":1,"x":0,"y":0,"w":1,"h":1,"name":"A","hidCode":4}
        ]});
        (
            capabilities,
            layout,
            json!({"actions":{"normal":[0,"usage"]}}),
        )
    }

    #[test]
    fn standalone_keyboard_can_omit_optional_features() {
        let (c, l, cat) = keyboard();
        capabilities(&c, &l, None).unwrap();
        capabilities(&c, &l, Some(&cat)).unwrap();
    }

    #[test]
    fn reject_unaddressable_keys_and_dangling_references() {
        let (mut c, mut l, mut cat) = keyboard();
        c["keymap"]["entrySize"] = json!(0);
        assert!(capabilities(&c, &l, None).is_err());
        c["keymap"]["entrySize"] = json!(2);
        l["keys"][0]["index"] = json!(2);
        assert!(capabilities(&c, &l, None).is_err());
        l["keys"][0]["index"] = json!(1);
        l["resolve"] = json!({"layer":0,"entries":2});
        assert!(capabilities(&c, &l, None).is_err());
        capabilities(&c, &l, Some(&cat)).unwrap();
        cat["actions"]["normal"] = json!([0, "__proto__"]);
        assert!(capabilities(&c, &l, Some(&cat)).is_err());
        cat["actions"]["normal"] = json!([0, "usage", 0]);
        assert!(capabilities(&c, &l, Some(&cat)).is_err());
    }

    #[test]
    fn reject_invalid_editor_offsets_and_nonadvancing_records() {
        let (mut c, l, _) = keyboard();
        c["profileBytes"] = json!(8);
        c["fields"] = json!({"winLock":8});
        c["settings"] = json!(["winLock"]);
        assert!(capabilities(&c, &l, None).is_err());
        c["fields"]["winLock"] = json!(0);
        c["trigger"] = json!({"strategy":"records","size":8,"stride":4,"enable":1,
            "values":[[1,2]],"min":0.1,"max":3.0,"step":0.1,"scale":100});
        capabilities(&c, &l, None).unwrap();
        c["trigger"]["stride"] = json!(0);
        assert!(capabilities(&c, &l, None).is_err());
        c["trigger"]["stride"] = json!(4);
        c["trigger"]["values"] = json!([[1, 2], [2, 3]]);
        assert!(capabilities(&c, &l, None).is_err());
    }

    #[test]
    fn macro_records_must_fit_and_fields_cannot_overlap() {
        let mut m = json!({"storage":"global","slots":2,"blockBytes":256,
            "directoryStride":4,"lengthOffset":2,
            "record":{"size":4,"state":[0,7,1],"key":3,"down":0,"kind":[0,0,3],"delay":[1,"le"]}});
        macros(&m).unwrap();
        m["record"]["size"] = json!(0);
        assert!(macros(&m).is_err());
        m["record"]["size"] = json!(4);
        m["record"]["kind"] = json!([0, 6, 2]);
        assert!(macros(&m).is_err());
        m["record"]["kind"] = json!([0, 0, 3]);
        m["directoryStride"] = json!(0);
        assert!(macros(&m).is_err());
    }

    #[test]
    fn lighting_rgb_must_fit_in_page() {
        let l = json!({"storage":"page","count":2,"layout":"interleaved","effects":[0,1],
            "customMode":0,"brightness":{"min":0,"max":4},"speed":{"min":0,"max":4},
            "fields":{"mode":0,"brightness":1,"speed":2,"direction":3,"colorMode":4,"rgb":5}});
        lighting(&l, 2, 8).unwrap();
        assert!(lighting(&l, 2, 7).is_err());
    }

    #[test]
    fn require_only_commands_used_by_the_declared_features() {
        let (mut c, l, cat) = keyboard();
        operations(&c, &l, Some(&cat), 1, false, |op| op == "writeLayer").unwrap();
        assert!(operations(&c, &l, None, 1, false, |_| false).is_err());
        c["requires"] = json!(["probe"]);
        assert!(operations(&c, &l, None, 1, false, |op| op == "writeLayer").is_err());
        c["requires"] = json!([]);
        c["settings"] = json!(["sleep"]);
        c["sleep"] = json!({"storage":"level"});
        operations(&c, &l, None, 1, false, |op| {
            matches!(op, "writeLayer" | "writeSleep")
        })
        .unwrap();
        assert!(operations(&c, &l, None, 1, false, |op| op != "writeSleep").is_err());
        assert!(operations(&c, &l, None, 2, false, |op| op != "readSlot").is_err());
    }
}
