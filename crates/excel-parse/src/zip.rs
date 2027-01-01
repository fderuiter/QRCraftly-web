/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

//! Plain Rust PKZip archive parser supporting STORED (0) and DEFLATE (8) compression.

extern crate alloc;
use super::inflate::{decompress_deflate, InflateError, MAX_UNCOMPRESSED_SIZE};
use alloc::string::String;
use alloc::vec::Vec;
use core::ops::ControlFlow;

#[derive(Debug, Clone)]
pub struct ZipFileEntry {
    pub name: String,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZipError {
    /// Decompression exceeded the total [`MAX_UNCOMPRESSED_SIZE`] budget.
    BudgetExceeded,
    /// Central Directory contains duplicate local offsets or overlapping compressed spans.
    AliasedEntries,
    /// Input is not a valid or usable ZIP archive.
    InvalidArchive,
}

fn get_u16_le(data: &[u8], offset: usize) -> Option<u16> {
    let end = offset.checked_add(2)?;
    let slice = data.get(offset..end)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn get_u32_le(data: &[u8], offset: usize) -> Option<u32> {
    let end = offset.checked_add(4)?;
    let slice = data.get(offset..end)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn is_shared_strings_entry(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with("sharedstrings.xml")
}

fn is_sheet1_entry(name: &str) -> bool {
    name.to_ascii_lowercase().contains("sheet1.xml")
}

fn is_sheet_entry(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("sheet") && lower.ends_with(".xml")
}

struct EntryKind {
    is_shared_strings: bool,
    is_sheet1: bool,
    is_sheet: bool,
}

struct ZipEntryCollector {
    entries: Vec<ZipFileEntry>,
    remaining_budget: usize,
    has_shared_strings: bool,
    has_sheet1: bool,
    has_any_sheet: bool,
}

impl ZipEntryCollector {
    fn new() -> Self {
        Self::with_capacity(0)
    }

    fn with_capacity(capacity: usize) -> Self {
        Self {
            entries: Vec::with_capacity(capacity),
            remaining_budget: MAX_UNCOMPRESSED_SIZE,
            has_shared_strings: false,
            has_sheet1: false,
            has_any_sheet: false,
        }
    }

    fn classify(&self, name: &str) -> Option<EntryKind> {
        let is_shared_strings = is_shared_strings_entry(name);
        let is_sheet1 = is_sheet1_entry(name);
        let is_sheet = is_sheet_entry(name);

        let should_decompress = if is_shared_strings {
            !self.has_shared_strings
        } else if is_sheet1 {
            !self.has_sheet1
        } else if is_sheet {
            !self.has_any_sheet && !self.has_sheet1
        } else {
            false
        };

        should_decompress.then_some(EntryKind {
            is_shared_strings,
            is_sheet1,
            is_sheet,
        })
    }

    fn collect(
        &mut self,
        name: String,
        kind: EntryKind,
        method: u16,
        comp_data: &[u8],
    ) -> Result<ControlFlow<()>, ZipError> {
        let file_bytes = match method {
            0 => {
                if comp_data.len() > self.remaining_budget {
                    return Err(ZipError::BudgetExceeded);
                }
                comp_data.to_vec()
            }
            8 => match decompress_deflate(comp_data, self.remaining_budget) {
                Ok(b) => b,
                Err(InflateError::BudgetExceeded { produced }) => {
                    self.remaining_budget = self.remaining_budget.saturating_sub(produced);
                    return Err(ZipError::BudgetExceeded);
                }
                Err(InflateError::CorruptStream { produced }) => {
                    self.remaining_budget = self.remaining_budget.saturating_sub(produced);
                    return Ok(ControlFlow::Continue(()));
                }
            },
            _ => Vec::new(),
        };

        self.remaining_budget = self.remaining_budget.saturating_sub(file_bytes.len());

        self.entries.push(ZipFileEntry {
            name,
            data: file_bytes,
        });

        if kind.is_shared_strings {
            self.has_shared_strings = true;
        }
        if kind.is_sheet1 {
            self.has_sheet1 = true;
            self.has_any_sheet = true;
        }
        if kind.is_sheet {
            self.has_any_sheet = true;
        }

        if self.has_sheet1 && self.has_shared_strings {
            Ok(ControlFlow::Break(()))
        } else {
            Ok(ControlFlow::Continue(()))
        }
    }

    fn into_entries(self) -> Vec<ZipFileEntry> {
        self.entries
    }
}

fn record_local_offset(seen_offsets: &mut Vec<usize>, offset: usize) -> Result<(), ZipError> {
    match seen_offsets.binary_search(&offset) {
        Ok(_) => Err(ZipError::AliasedEntries),
        Err(idx) => {
            seen_offsets.insert(idx, offset);
            Ok(())
        }
    }
}

fn record_compressed_span(
    seen_spans: &mut Vec<(usize, usize)>,
    start: usize,
    end: usize,
) -> Result<(), ZipError> {
    if start >= end {
        return Ok(());
    }
    let idx = seen_spans.partition_point(|&(s, _)| s < start);
    if idx > 0 && seen_spans[idx - 1].1 > start {
        return Err(ZipError::AliasedEntries);
    }
    if idx < seen_spans.len() && seen_spans[idx].0 < end {
        return Err(ZipError::AliasedEntries);
    }
    seen_spans.insert(idx, (start, end));
    Ok(())
}

pub fn parse_zip(data: &[u8]) -> Result<Vec<ZipFileEntry>, ZipError> {
    if data.len() < 22 {
        return Err(ZipError::InvalidArchive);
    }

    // 1. Try Central Directory parsing first; do not fall back on budget or alias failures.
    match parse_zip_central_dir(data, false) {
        Ok((cd_entries, _)) if !cd_entries.is_empty() => return Ok(cd_entries),
        Err(err @ (ZipError::BudgetExceeded | ZipError::AliasedEntries)) => return Err(err),
        Ok(_) | Err(ZipError::InvalidArchive) => {}
    }

    // 2. Fallback: sequential local headers scan
    let mut collector = ZipEntryCollector::new();
    let mut offset: usize = 0;

    while offset.saturating_add(30) <= data.len() {
        let sig_end = match offset.checked_add(4) {
            Some(e) => e,
            None => break,
        };

        if data.get(offset..sig_end) == Some(b"PK\x03\x04") {
            let method = match offset.checked_add(8).and_then(|o| get_u16_le(data, o)) {
                Some(m) => m,
                None => break,
            };
            let comp_size = match offset.checked_add(18).and_then(|o| get_u32_le(data, o)) {
                Some(s) => s as usize,
                None => break,
            };
            let fn_len = match offset.checked_add(26).and_then(|o| get_u16_le(data, o)) {
                Some(l) => l as usize,
                None => break,
            };
            let extra_len = match offset.checked_add(28).and_then(|o| get_u16_le(data, o)) {
                Some(l) => l as usize,
                None => break,
            };

            let name_start = match offset.checked_add(30) {
                Some(s) => s,
                None => break,
            };
            let data_start = match name_start
                .checked_add(fn_len)
                .and_then(|s| s.checked_add(extra_len))
            {
                Some(s) => s,
                None => break,
            };

            let name_end = match name_start.checked_add(fn_len) {
                Some(e) => e,
                None => break,
            };
            let name_bytes = match data.get(name_start..name_end) {
                Some(b) => b,
                None => break,
            };
            let name = String::from_utf8_lossy(name_bytes).into_owned();

            let comp_end = match data_start.checked_add(comp_size) {
                Some(e) => e,
                None => break,
            };

            let Some(kind) = collector.classify(&name) else {
                offset = comp_end;
                continue;
            };

            let comp_data = match data.get(data_start..comp_end) {
                Some(d) => d,
                None => break,
            };

            if collector.collect(name, kind, method, comp_data)?.is_break() {
                break;
            }

            offset = comp_end;
        } else {
            offset = match offset.checked_add(1) {
                Some(o) => o,
                None => break,
            };
        }
    }

    let entries = collector.into_entries();
    if entries.is_empty() {
        Err(ZipError::InvalidArchive)
    } else {
        Ok(entries)
    }
}

/// Strict Excel imports use the central directory to check the sheet count before accepting
/// a worksheet. The permissive Bulk CSV path can still read old files without a directory.
pub fn parse_xlsx_zip(data: &[u8]) -> Result<(Vec<ZipFileEntry>, usize), ZipError> {
    parse_zip_central_dir(data, true)
}

fn is_xlsx_sheet_part(name: &str, folder: &str) -> bool {
    name.strip_prefix(folder)
        .is_some_and(|part| !part.contains('/') && part.ends_with(".xml"))
}

fn parse_zip_central_dir(
    data: &[u8],
    strict: bool,
) -> Result<(Vec<ZipFileEntry>, usize), ZipError> {
    if data.len() < 22 {
        return Err(ZipError::InvalidArchive);
    }

    // Find End of Central Directory record (PK\x05\x06)
    let max_search = data.len().min(65557);
    let search_start = data
        .len()
        .checked_sub(max_search)
        .ok_or(ZipError::InvalidArchive)?;
    let search_end = data.len().checked_sub(22).ok_or(ZipError::InvalidArchive)?;
    let mut eocd_pos = None;

    for i in (search_start..=search_end).rev() {
        let sig_end = match i.checked_add(4) {
            Some(e) => e,
            None => continue,
        };
        if data.get(i..sig_end) == Some(b"PK\x05\x06") {
            eocd_pos = Some(i);
            break;
        }
    }

    let eocd = eocd_pos.ok_or(ZipError::InvalidArchive)?;
    let cd_count = eocd
        .checked_add(10)
        .and_then(|o| get_u16_le(data, o))
        .ok_or(ZipError::InvalidArchive)? as usize;
    let cd_size = eocd
        .checked_add(12)
        .and_then(|o| get_u32_le(data, o))
        .ok_or(ZipError::InvalidArchive)? as usize;
    let cd_offset = eocd
        .checked_add(16)
        .and_then(|o| get_u32_le(data, o))
        .ok_or(ZipError::InvalidArchive)? as usize;

    let cd_end = cd_offset
        .checked_add(cd_size)
        .ok_or(ZipError::InvalidArchive)?;
    if cd_end > data.len() {
        return Err(ZipError::InvalidArchive);
    }

    let mut collector = ZipEntryCollector::with_capacity(cd_count.min(1024));
    let mut seen_offsets = Vec::new();
    let mut seen_spans = Vec::new();
    let mut cd_pos = cd_offset;
    let mut sheet_count = 0;
    let mut has_workbook = false;

    for _ in 0..cd_count {
        let cd_sig_end = match cd_pos.checked_add(4) {
            Some(e) => e,
            None => break,
        };
        if data.get(cd_pos..cd_sig_end) != Some(b"PK\x01\x02") {
            if strict {
                return Err(ZipError::InvalidArchive);
            }
            break;
        }

        let method = cd_pos
            .checked_add(10)
            .and_then(|o| get_u16_le(data, o))
            .ok_or(ZipError::InvalidArchive)?;
        let comp_size = cd_pos
            .checked_add(20)
            .and_then(|o| get_u32_le(data, o))
            .ok_or(ZipError::InvalidArchive)? as usize;
        let fn_len = cd_pos
            .checked_add(28)
            .and_then(|o| get_u16_le(data, o))
            .ok_or(ZipError::InvalidArchive)? as usize;
        let extra_len = cd_pos
            .checked_add(30)
            .and_then(|o| get_u16_le(data, o))
            .ok_or(ZipError::InvalidArchive)? as usize;
        let comment_len = cd_pos
            .checked_add(32)
            .and_then(|o| get_u16_le(data, o))
            .ok_or(ZipError::InvalidArchive)? as usize;
        let local_offset = cd_pos
            .checked_add(42)
            .and_then(|o| get_u32_le(data, o))
            .ok_or(ZipError::InvalidArchive)? as usize;

        let name_start = cd_pos.checked_add(46).ok_or(ZipError::InvalidArchive)?;
        let name_end = name_start
            .checked_add(fn_len)
            .ok_or(ZipError::InvalidArchive)?;
        let name_bytes = data
            .get(name_start..name_end)
            .ok_or(ZipError::InvalidArchive)?;
        let name = String::from_utf8_lossy(name_bytes).into_owned();

        let advance = 46usize
            .checked_add(fn_len)
            .and_then(|n| n.checked_add(extra_len))
            .and_then(|n| n.checked_add(comment_len))
            .ok_or(ZipError::InvalidArchive)?;
        cd_pos = cd_pos
            .checked_add(advance)
            .ok_or(ZipError::InvalidArchive)?;

        if strict && cd_pos > cd_end {
            return Err(ZipError::InvalidArchive);
        }

        record_local_offset(&mut seen_offsets, local_offset)?;

        let local_span = local_offset
            .checked_add(4)
            .filter(|&sig_end| data.get(local_offset..sig_end) == Some(b"PK\x03\x04"))
            .and_then(|_| {
                let loc_fn_len = get_u16_le(data, local_offset.checked_add(26)?)? as usize;
                let loc_extra_len = get_u16_le(data, local_offset.checked_add(28)?)? as usize;
                let data_start = local_offset
                    .checked_add(30)?
                    .checked_add(loc_fn_len)?
                    .checked_add(loc_extra_len)?;
                let comp_end = data_start.checked_add(comp_size)?;
                let comp_data = data.get(data_start..comp_end)?;
                Some((data_start, comp_end, comp_data))
            });

        if let Some((data_start, comp_end, _)) = local_span {
            record_compressed_span(&mut seen_spans, data_start, comp_end)?;
        }

        if strict {
            has_workbook |= name == "xl/workbook.xml";
            let worksheet = is_xlsx_sheet_part(&name, "xl/worksheets/");
            if worksheet || is_xlsx_sheet_part(&name, "xl/chartsheets/") {
                sheet_count += 1;
            }
            if !worksheet && name != "xl/sharedStrings.xml" {
                continue;
            }
        }

        let Some(kind) = collector.classify(&name) else {
            continue;
        };

        let Some((_, _, comp_data)) = local_span else {
            let has_sig = local_offset
                .checked_add(4)
                .is_some_and(|sig_end| data.get(local_offset..sig_end) == Some(b"PK\x03\x04"));
            if has_sig {
                return Err(ZipError::InvalidArchive);
            }
            continue;
        };

        if collector.collect(name, kind, method, comp_data)?.is_break() && !strict {
            break;
        }
    }

    if strict && (!has_workbook || cd_pos != cd_end) {
        return Err(ZipError::InvalidArchive);
    }
    Ok((collector.into_entries(), sheet_count))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_central_dir_does_not_panic() {
        // Construct malformed ZIP data that has EOCD header with huge central directory offset
        let mut malformed = Vec::new();
        malformed.extend_from_slice(b"PK\x05\x06"); // EOCD signature
        malformed.extend_from_slice(&[0u8; 6]); // disk numbers and cd counts
        malformed.extend_from_slice(&[0xFF, 0xFF, 0x00, 0x00]); // cd_size
        malformed.extend_from_slice(&[0xFF, 0xFF, 0xFF, 0x7F]); // cd_offset out of bounds
        malformed.extend_from_slice(&[0u8; 2]); // comment len

        assert_eq!(parse_zip(&malformed).unwrap_err(), ZipError::InvalidArchive);
    }

    #[test]
    fn truncated_zip_returns_none() {
        let truncated = b"PK\x03\x04\x0a\x00";
        assert_eq!(parse_zip(truncated).unwrap_err(), ZipError::InvalidArchive);
    }

    #[test]
    fn stops_after_finding_sheet_xml_in_multisheet_zip() {
        // Construct a zip file containing sheet1.xml followed by sheet2.xml
        fn append_local_file(zip: &mut Vec<u8>, name: &str, content: &[u8]) -> usize {
            let offset = zip.len();
            zip.extend_from_slice(b"PK\x03\x04");
            zip.extend_from_slice(&[20, 0]); // version
            zip.extend_from_slice(&[0, 0]); // flags
            zip.extend_from_slice(&[0, 0]); // method (stored)
            zip.extend_from_slice(&[0, 0, 0, 0]); // time/date
            zip.extend_from_slice(&[0, 0, 0, 0]); // crc
            zip.extend_from_slice(&(content.len() as u32).to_le_bytes()); // comp size
            zip.extend_from_slice(&(content.len() as u32).to_le_bytes()); // uncomp size
            zip.extend_from_slice(&(name.len() as u16).to_le_bytes()); // fn len
            zip.extend_from_slice(&[0, 0]); // extra len
            zip.extend_from_slice(name.as_bytes());
            zip.extend_from_slice(content);
            offset
        }

        let mut zip = Vec::new();
        let off1 = append_local_file(&mut zip, "xl/worksheets/sheet1.xml", b"<sheet1/>");
        let _off2 = append_local_file(&mut zip, "xl/worksheets/sheet2.xml", b"<sheet2/>");

        // Add central directory
        let cd_start = zip.len();
        let cd_entries = [
            ("xl/worksheets/sheet1.xml", b"<sheet1/>".len(), off1),
            ("xl/worksheets/sheet2.xml", b"<sheet2/>".len(), _off2),
        ];

        for (name, len, loc_off) in &cd_entries {
            zip.extend_from_slice(b"PK\x01\x02");
            zip.extend_from_slice(&[20, 0, 20, 0]); // versions
            zip.extend_from_slice(&[0, 0, 0, 0]); // flags & method
            zip.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]); // time/date & crc
            zip.extend_from_slice(&(*len as u32).to_le_bytes()); // comp
            zip.extend_from_slice(&(*len as u32).to_le_bytes()); // uncomp
            zip.extend_from_slice(&(name.len() as u16).to_le_bytes()); // fn
            zip.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // extra, comment, disk, attrs
            zip.extend_from_slice(&(*loc_off as u32).to_le_bytes()); // local offset
            zip.extend_from_slice(name.as_bytes());
        }

        let cd_size = zip.len() - cd_start;
        zip.extend_from_slice(b"PK\x05\x06");
        zip.extend_from_slice(&[0, 0, 0, 0]); // disk numbers
        zip.extend_from_slice(&(cd_entries.len() as u16).to_le_bytes()); // entries on disk
        zip.extend_from_slice(&(cd_entries.len() as u16).to_le_bytes()); // total entries
        zip.extend_from_slice(&(cd_size as u32).to_le_bytes()); // cd size
        zip.extend_from_slice(&(cd_start as u32).to_le_bytes()); // cd offset
        zip.extend_from_slice(&[0, 0]); // comment len

        let parsed = parse_zip(&zip).expect("Should parse zip successfully");
        assert_eq!(
            parsed.len(),
            1,
            "Should stop after sheet1.xml and not parse sheet2.xml"
        );
        assert_eq!(parsed[0].name, "xl/worksheets/sheet1.xml");
    }

    fn append_local_entry(
        zip: &mut Vec<u8>,
        name: &str,
        method: u16,
        payload: &[u8],
        uncomp_size: u32,
    ) -> usize {
        let offset = zip.len();
        zip.extend_from_slice(b"PK\x03\x04");
        zip.extend_from_slice(&[20, 0]); // version
        zip.extend_from_slice(&[0, 0]); // flags
        zip.extend_from_slice(&method.to_le_bytes()); // method
        zip.extend_from_slice(&[0, 0, 0, 0]); // time/date
        zip.extend_from_slice(&[0, 0, 0, 0]); // crc
        zip.extend_from_slice(&(payload.len() as u32).to_le_bytes()); // comp size
        zip.extend_from_slice(&uncomp_size.to_le_bytes()); // uncomp size
        zip.extend_from_slice(&(name.len() as u16).to_le_bytes()); // fn len
        zip.extend_from_slice(&[0, 0]); // extra len
        zip.extend_from_slice(name.as_bytes());
        zip.extend_from_slice(payload);
        offset
    }

    fn build_cd_zip(entries: &[(&str, u16, &[u8])]) -> Vec<u8> {
        let mut zip = Vec::new();
        let mut meta = Vec::new();
        for &(name, method, payload) in entries {
            let off = append_local_entry(&mut zip, name, method, payload, payload.len() as u32);
            meta.push((name, method, payload.len(), off));
        }

        let cd_start = zip.len();
        for &(name, method, comp_len, loc_off) in &meta {
            zip.extend_from_slice(b"PK\x01\x02");
            zip.extend_from_slice(&[20, 0, 20, 0]); // versions
            zip.extend_from_slice(&[0, 0]); // flags
            zip.extend_from_slice(&method.to_le_bytes()); // method
            zip.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]); // time/date & crc
            zip.extend_from_slice(&(comp_len as u32).to_le_bytes()); // comp
            zip.extend_from_slice(&(comp_len as u32).to_le_bytes()); // uncomp
            zip.extend_from_slice(&(name.len() as u16).to_le_bytes()); // fn
            zip.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // extra, comment, disk, attrs
            zip.extend_from_slice(&(loc_off as u32).to_le_bytes()); // local offset
            zip.extend_from_slice(name.as_bytes());
        }

        let cd_size = zip.len() - cd_start;
        zip.extend_from_slice(b"PK\x05\x06");
        zip.extend_from_slice(&[0, 0, 0, 0]); // disk numbers
        zip.extend_from_slice(&(meta.len() as u16).to_le_bytes());
        zip.extend_from_slice(&(meta.len() as u16).to_le_bytes());
        zip.extend_from_slice(&(cd_size as u32).to_le_bytes());
        zip.extend_from_slice(&(cd_start as u32).to_le_bytes());
        zip.extend_from_slice(&[0, 0]); // comment len
        zip
    }

    fn build_local_only_zip(entries: &[(&str, u16, &[u8])]) -> Vec<u8> {
        let mut zip = Vec::new();
        for &(name, method, payload) in entries {
            append_local_entry(&mut zip, name, method, payload, payload.len() as u32);
        }
        zip
    }

    #[test]
    fn local_header_fallback_selects_sheet_and_shared_strings_only() {
        let zip = build_local_only_zip(&[
            ("docProps/app.xml", 0, b"<Properties/>"),
            ("xl/worksheets/sheet1.xml", 0, b"<sheet1/>"),
            ("xl/styles.xml", 0, b"<styleSheet/>"),
            ("xl/sharedStrings.xml", 0, b"<sst/>"),
            ("xl/worksheets/sheet2.xml", 0, b"<sheet2/>"),
        ]);

        let parsed = parse_zip(&zip).expect("local fallback should parse entries");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].name, "xl/worksheets/sheet1.xml");
        assert_eq!(parsed[0].data, b"<sheet1/>");
        assert_eq!(parsed[1].name, "xl/sharedStrings.xml");
        assert_eq!(parsed[1].data, b"<sst/>");
    }

    #[test]
    fn early_exits_after_sheet1_and_shared_strings_on_both_paths() {
        // Put a trailing entry with invalid method / extra sheet after both required entries.
        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/worksheets/sheet1.xml", 0, b"<sheet1/>"),
            ("xl/sharedStrings.xml", 0, b"<sst/>"),
            ("xl/worksheets/sheet2.xml", 0, b"<sheet2/>"),
        ];

        for zip in [build_cd_zip(entries), build_local_only_zip(entries)] {
            let parsed = parse_zip(&zip).expect("should parse archive");
            assert_eq!(parsed.len(), 2);
            assert_eq!(parsed[0].name, "xl/worksheets/sheet1.xml");
            assert_eq!(parsed[1].name, "xl/sharedStrings.xml");
        }
    }

    #[test]
    fn stored_budget_overflow_breaks_immediately_on_both_paths() {
        // First entry consumes almost the whole budget; second entry exceeds remaining budget
        // and must fail closed immediately without allowing a third small entry.
        let near_budget = alloc::vec![b'a'; MAX_UNCOMPRESSED_SIZE - 4];
        let overflow = b"12345"; // 5 > 4 remaining
        let small_tail = b"<ok/>";

        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/sharedStrings.xml", 0, &near_budget),
            ("xl/worksheets/sheet1.xml", 0, overflow),
            ("xl/worksheets/sheet2.xml", 0, small_tail),
        ];

        for zip in [build_cd_zip(entries), build_local_only_zip(entries)] {
            assert_eq!(parse_zip(&zip).unwrap_err(), ZipError::BudgetExceeded);
        }
    }

    #[test]
    fn failed_deflate_entry_is_skipped_on_both_paths() {
        // Corrupted DEFLATE payload on sheet1.xml must be skipped so scanning continues to sheet2.xml.
        let corrupt_deflate: &[u8] = &[0xFF, 0xFF, 0xFF, 0xFF];
        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/worksheets/sheet1.xml", 8, corrupt_deflate),
            ("xl/worksheets/sheet2.xml", 0, b"<sheet2/>"),
        ];

        for zip in [build_cd_zip(entries), build_local_only_zip(entries)] {
            let parsed = parse_zip(&zip).expect("should skip failed deflate and collect sheet2");
            assert_eq!(parsed.len(), 1);
            assert_eq!(parsed[0].name, "xl/worksheets/sheet2.xml");
            assert_eq!(parsed[0].data, b"<sheet2/>");
        }
    }

    #[test]
    fn unknown_compression_method_pushes_empty_vec_and_sets_flags() {
        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/worksheets/sheet1.xml", 99, b"opaque"),
            ("xl/worksheets/sheet2.xml", 0, b"<sheet2/>"),
        ];

        for zip in [build_cd_zip(entries), build_local_only_zip(entries)] {
            let parsed = parse_zip(&zip).expect("should keep unknown-method entry as empty Vec");
            assert_eq!(parsed.len(), 1);
            assert_eq!(parsed[0].name, "xl/worksheets/sheet1.xml");
            assert!(parsed[0].data.is_empty());
        }
    }

    /// Builds a tiny fixed-Huffman DEFLATE stream that expands to `1 + repeat_258 * 258` `'a'`
    /// bytes. When `corrupt_tail` is true, appends a reserved block type (`BTYPE=11`) instead of
    /// ending the stream so decompression fails after producing those bytes.
    fn build_repeated_a_deflate(repeat_258: usize, corrupt_tail: bool) -> Vec<u8> {
        struct BitWriter {
            bytes: Vec<u8>,
            buf: u32,
            bits: u8,
        }
        impl BitWriter {
            fn new() -> Self {
                Self {
                    bytes: Vec::new(),
                    buf: 0,
                    bits: 0,
                }
            }
            fn push_bits_lsb(&mut self, val: u32, count: u8) {
                self.buf |= val << self.bits;
                self.bits += count;
                while self.bits >= 8 {
                    self.bytes.push((self.buf & 0xFF) as u8);
                    self.buf >>= 8;
                    self.bits -= 8;
                }
            }
            fn push_huffman_msb(&mut self, code: u16, len: u8) {
                for shift in (0..len).rev() {
                    let bit = u32::from((code >> shift) & 1);
                    self.push_bits_lsb(bit, 1);
                }
            }
            fn finish(mut self) -> Vec<u8> {
                if self.bits > 0 {
                    self.bytes.push((self.buf & 0xFF) as u8);
                }
                self.bytes
            }
        }

        let mut w = BitWriter::new();
        // BFINAL = 0 if corrupt_tail follows, else 1; BTYPE = 01 (fixed Huffman)
        w.push_bits_lsb(u32::from(!corrupt_tail), 1);
        w.push_bits_lsb(0b01, 2);
        // Literal 'a' (97): 8-bit fixed Huffman code = 48 + 97 = 145
        w.push_huffman_msb(145, 8);
        // Repeat length 258 (sym 285 -> 8-bit code 197) at distance 1 (sym 0 -> 5-bit code 0)
        for _ in 0..repeat_258 {
            w.push_huffman_msb(197, 8);
            w.push_huffman_msb(0, 5);
        }
        // End-of-block symbol 256 (7-bit code 0)
        w.push_huffman_msb(0, 7);
        if corrupt_tail {
            // Next block: BFINAL=1, BTYPE=11 (reserved/corrupt)
            w.push_bits_lsb(1, 1);
            w.push_bits_lsb(0b11, 2);
        }
        w.finish()
    }

    fn append_cd_entry(
        zip: &mut Vec<u8>,
        name: &str,
        method: u16,
        comp_len: usize,
        loc_off: usize,
    ) {
        zip.extend_from_slice(b"PK\x01\x02");
        zip.extend_from_slice(&[20, 0, 20, 0]);
        zip.extend_from_slice(&[0, 0]);
        zip.extend_from_slice(&method.to_le_bytes());
        zip.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]);
        zip.extend_from_slice(&(comp_len as u32).to_le_bytes());
        zip.extend_from_slice(&(comp_len as u32).to_le_bytes());
        zip.extend_from_slice(&(name.len() as u16).to_le_bytes());
        zip.extend_from_slice(&[0; 12]);
        zip.extend_from_slice(&(loc_off as u32).to_le_bytes());
        zip.extend_from_slice(name.as_bytes());
    }

    fn append_eocd(zip: &mut Vec<u8>, count: usize, cd_start: usize) {
        let cd_size = zip.len() - cd_start;
        zip.extend_from_slice(b"PK\x05\x06");
        zip.extend_from_slice(&[0, 0, 0, 0]);
        zip.extend_from_slice(&(count as u16).to_le_bytes());
        zip.extend_from_slice(&(count as u16).to_le_bytes());
        zip.extend_from_slice(&(cd_size as u32).to_le_bytes());
        zip.extend_from_slice(&(cd_start as u32).to_le_bytes());
        zip.extend_from_slice(&[0, 0]);
    }

    #[test]
    fn rejects_duplicate_local_offsets_in_both_modes_without_local_fallback() {
        let mut zip = Vec::new();
        let off_wb = append_local_entry(&mut zip, "xl/workbook.xml", 0, b"<workbook/>", 11);
        let off_sheet =
            append_local_entry(&mut zip, "xl/worksheets/sheet1.xml", 0, b"<sheet1/>", 9);

        let cd_start = zip.len();
        append_cd_entry(&mut zip, "xl/workbook.xml", 0, 11, off_wb);
        append_cd_entry(&mut zip, "xl/worksheets/sheet1.xml", 0, 9, off_sheet);
        // Duplicate local_offset pointing to the same sheet1 entry
        append_cd_entry(&mut zip, "xl/worksheets/sheet2.xml", 0, 9, off_sheet);
        append_eocd(&mut zip, 3, cd_start);

        assert_eq!(parse_zip(&zip).unwrap_err(), ZipError::AliasedEntries);
        assert_eq!(parse_xlsx_zip(&zip).unwrap_err(), ZipError::AliasedEntries);
    }

    #[test]
    fn rejects_overlapping_compressed_spans_in_both_modes() {
        let mut zip = Vec::new();
        let off_wb = append_local_entry(&mut zip, "xl/workbook.xml", 0, b"<workbook/>", 11);
        let off_sheet1 =
            append_local_entry(&mut zip, "xl/worksheets/sheet1.xml", 0, b"<sheet1/>", 9);
        let off_sheet2 =
            append_local_entry(&mut zip, "xl/worksheets/sheet2.xml", 0, b"<sheet2/>", 9);

        // Claim sheet1's compressed span reaches across sheet2's local header and payload
        let overlapping_len = zip.len() - (off_sheet1 + 30 + "xl/worksheets/sheet1.xml".len());

        let cd_start = zip.len();
        append_cd_entry(&mut zip, "xl/workbook.xml", 0, 11, off_wb);
        append_cd_entry(
            &mut zip,
            "xl/worksheets/sheet1.xml",
            0,
            overlapping_len,
            off_sheet1,
        );
        append_cd_entry(&mut zip, "xl/worksheets/sheet2.xml", 0, 9, off_sheet2);
        append_eocd(&mut zip, 3, cd_start);

        assert_eq!(parse_zip(&zip).unwrap_err(), ZipError::AliasedEntries);
        assert_eq!(parse_xlsx_zip(&zip).unwrap_err(), ZipError::AliasedEntries);
    }

    #[test]
    fn repeated_failing_deflate_streams_deduct_budget_and_abort() {
        // Each failing stream produces ~16 MiB before hitting a corrupt tail.
        // 5 distinct entries = ~80 MiB > 64 MiB total budget, so the 5th must abort with BudgetExceeded.
        let repeat_16_mib = (16 * 1024 * 1024) / 258;
        let failing_stream = build_repeated_a_deflate(repeat_16_mib, true);
        assert!(failing_stream.len() < 200 * 1024);

        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/workbook.xml", 0, b"<workbook/>"),
            ("xl/worksheets/sheet1.xml", 8, &failing_stream),
            ("xl/worksheets/sheet2.xml", 8, &failing_stream),
            ("xl/worksheets/sheet3.xml", 8, &failing_stream),
            ("xl/worksheets/sheet4.xml", 8, &failing_stream),
            ("xl/worksheets/sheet5.xml", 8, &failing_stream),
            ("xl/worksheets/sheet6.xml", 0, b"<sheet6/>"),
        ];

        let zip = build_cd_zip(entries);
        assert_eq!(parse_zip(&zip).unwrap_err(), ZipError::BudgetExceeded);
        assert_eq!(parse_xlsx_zip(&zip).unwrap_err(), ZipError::BudgetExceeded);
    }

    #[test]
    fn strict_mode_aborts_immediately_on_budget_overflow_and_permissive_does_not_fallback() {
        // Single stream exceeding 64 MiB (> MAX_UNCOMPRESSED_SIZE)
        let repeat_over_64_mib = (MAX_UNCOMPRESSED_SIZE / 258) + 2;
        let oversized_stream = build_repeated_a_deflate(repeat_over_64_mib, false);
        assert!(oversized_stream.len() < 1024 * 1024);

        let entries: &[(&str, u16, &[u8])] = &[
            ("xl/workbook.xml", 0, b"<workbook/>"),
            ("xl/worksheets/sheet1.xml", 8, &oversized_stream),
            ("xl/worksheets/sheet2.xml", 0, b"<sheet2/>"),
        ];

        let zip = build_cd_zip(entries);
        // Permissive mode must NOT fall back to local headers to return sheet2.xml
        assert_eq!(parse_zip(&zip).unwrap_err(), ZipError::BudgetExceeded);
        // Strict mode must abort immediately with BudgetExceeded instead of continuing
        assert_eq!(parse_xlsx_zip(&zip).unwrap_err(), ZipError::BudgetExceeded);
    }
}
