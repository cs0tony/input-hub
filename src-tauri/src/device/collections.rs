//! An interface can export several collections, including nested ones.
//! Only a Collection's usage is a selector. Usages of individual keys and
//! data fields are not device usages.
use crate::plugin::Profile;
use std::collections::BTreeSet;

pub(super) type Usage = (u16, u16);

#[derive(Default)]
pub(super) struct Collections {
    pub usages: BTreeSet<Usage>,
    input: BTreeSet<u8>,
    output: BTreeSet<u8>,
    feature: BTreeSet<u8>,
}

impl Collections {
    pub fn matching_usage(&self, p: &Profile) -> Option<Usage> {
        if p.input_report_id
            .is_some_and(|id| !self.input.contains(&id))
            || p.output_report_id
                .is_some_and(|id| !self.output.contains(&id))
            || p.feature_report_id
                .is_some_and(|id| !self.feature.contains(&id))
        {
            return None;
        }
        self.usages.iter().copied().find(|&(page, usage)| {
            p.usage_page.map_or(true, |v| v == page) && p.usage.map_or(true, |v| v == usage)
        })
    }

    // Parse the HID short items relevant to matching. Global state is scoped
    // by Push/Pop, and local usages expire at the next Main item.
    pub fn parse(mut bytes: &[u8]) -> Option<Self> {
        let mut result = Self::default();
        let (mut page, mut report) = (0u16, 0u8);
        let mut stack = Vec::new();
        let mut depth = 0usize;
        let mut local = None;
        while let Some((&prefix, rest)) = bytes.split_first() {
            if prefix == 0xfe {
                bytes = rest.get(2 + usize::from(*rest.first()?)..)?;
                continue;
            }
            let len = [0, 1, 2, 4][usize::from(prefix & 3)];
            let mut raw = [0; 4];
            raw[..len].copy_from_slice(rest.get(..len)?);
            let value = u32::from_le_bytes(raw);
            bytes = &rest[len..];
            match prefix & 0xfc {
                0x04 => page = value.try_into().ok()?,
                0x84 => report = value.try_into().ok()?,
                0xa4 => stack.push((page, report)),
                0xb4 => (page, report) = stack.pop()?,
                0x08 | 0x18 => {
                    // A four-byte usage embeds its own usage page.
                    let page = if len == 4 { (value >> 16) as u16 } else { page };
                    local.get_or_insert((page, value as u16));
                }
                0xa0 => {
                    depth += 1;
                    if let Some(usage) = local {
                        result.usages.insert(usage);
                    }
                }
                0xc0 => depth = depth.checked_sub(1)?,
                0x80 if depth > 0 => {
                    result.input.insert(report);
                }
                0x90 if depth > 0 => {
                    result.output.insert(report);
                }
                0xb0 if depth > 0 => {
                    result.feature.insert(report);
                }
                _ => {}
            }
            if prefix & 0x0c == 0 {
                local = None;
            }
        }
        (depth == 0 && stack.is_empty()).then_some(result)
    }
}
