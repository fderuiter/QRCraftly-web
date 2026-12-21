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

//! Plain Rust XML & Excel cell parser for XLSX sharedStrings, sheet XML, SpreadsheetML & HTML tables.

extern crate alloc;
use alloc::borrow::{Cow, ToOwned};
use alloc::string::String;
use alloc::vec::Vec;

pub fn unescape_xml(input: &str) -> Cow<'_, str> {
    if !input.as_bytes().contains(&b'&') {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();

    while let Some(c) = chars.next() {
        if c == '&' {
            let mut entity = String::new();
            let mut matched = false;
            while let Some(&nc) = chars.peek() {
                chars.next();
                if nc == ';' {
                    matched = true;
                    break;
                }
                entity.push(nc);
                if entity.len() > 10 {
                    break;
                }
            }
            if matched {
                match entity.as_str() {
                    "amp" => out.push('&'),
                    "lt" => out.push('<'),
                    "gt" => out.push('>'),
                    "quot" => out.push('"'),
                    "apos" => out.push('\''),
                    s if s.starts_with('#') => {
                        let num_str = &s[1..];
                        let code = if num_str.starts_with('x') || num_str.starts_with('X') {
                            u32::from_str_radix(&num_str[1..], 16).ok()
                        } else {
                            num_str.parse::<u32>().ok()
                        };
                        if let Some(ch) = code.and_then(char::from_u32) {
                            out.push(ch);
                        } else {
                            out.push('&');
                            out.push_str(&entity);
                            out.push(';');
                        }
                    }
                    _ => {
                        out.push('&');
                        out.push_str(&entity);
                        out.push(';');
                    }
                }
            } else {
                out.push('&');
                out.push_str(&entity);
            }
        } else {
            out.push(c);
        }
    }
    Cow::Owned(out)
}

pub fn parse_shared_strings(xml: &str) -> Vec<String> {
    let mut strings = Vec::new();
    let mut pos = 0;

    while let Some(si_start) = xml[pos..].find("<si") {
        let abs_start = pos + si_start;
        if let Some(si_end) = xml[abs_start..].find("</si>") {
            let abs_end = abs_start + si_end + 5;
            let block = &xml[abs_start..abs_end];

            let mut val = String::new();
            let mut t_pos = 0;
            while let Some(t_open) = block[t_pos..].find("<t") {
                let open_idx = t_pos + t_open;
                if let Some(tag_close) = block[open_idx..].find('>') {
                    let content_start = open_idx + tag_close + 1;
                    if let Some(t_end) = block[content_start..].find("</t>") {
                        let text = &block[content_start..content_start + t_end];
                        val.push_str(&unescape_xml(text));
                        t_pos = content_start + t_end + 4;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }

            strings.push(val);
            pos = abs_end;
        } else {
            break;
        }
    }

    strings
}

/// Excel's sheet limits: 16,384 columns (A to XFD) and 1,048,576 rows. A reference past them can
/// only come from a crafted file, and padding a row or the sheet out to it would exhaust memory
/// (#1584), so such cells and rows are skipped.
pub const MAX_COLUMNS: usize = 16_384;
pub const MAX_ROWS: usize = 1_048_576;

/// Total materialized cell budget (above [`MAX_COLUMNS`] so a single row reaching `XFD` still
/// parses, while sparse multi-row `XFD` workbooks and million-row gaps abort before expanding).
pub const MAX_TOTAL_CELLS: usize = 500_000;

/// Maximum CSV output size in bytes (2 MiB, aligned with `MAX_BULK_CSV_CHARS` on the TypeScript side).
pub const MAX_CSV_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

/// Failure returned when a worksheet exceeds [`MAX_TOTAL_CELLS`] or [`MAX_CSV_OUTPUT_BYTES`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SheetBudgetError {
    TooManyCells,
    OutputTooLarge,
}

/// Converts column letters (`A`, `AA`, `XFD`) to a 0-based index. A column past [`MAX_COLUMNS`]
/// returns `MAX_COLUMNS`, so callers need only one bound check and the arithmetic cannot overflow.
pub fn col_letters_to_index(col: &str) -> usize {
    let mut index = 0usize;
    for c in col.chars() {
        let digit = if c.is_ascii_uppercase() {
            (c as usize) - ('A' as usize) + 1
        } else if c.is_ascii_lowercase() {
            (c as usize) - ('a' as usize) + 1
        } else {
            continue;
        };
        index = index * 26 + digit;
        if index > MAX_COLUMNS {
            return MAX_COLUMNS;
        }
    }
    if index > 0 {
        index - 1
    } else {
        0
    }
}

/// Parses a 1-based row number to a 0-based index. A number past [`MAX_ROWS`], including one too
/// long for `usize`, returns `MAX_ROWS`.
fn row_number_to_index(digits: &str) -> usize {
    if digits.len() > 7 {
        return MAX_ROWS;
    }
    digits
        .parse::<usize>()
        .unwrap_or(1)
        .saturating_sub(1)
        .min(MAX_ROWS)
}

pub fn parse_cell_ref(r_attr: &str) -> (usize, usize) {
    let mut col_val = 0usize;
    let mut col_overflow = false;
    let mut row_val = 0usize;
    let mut digit_count = 0usize;

    for b in r_attr.bytes() {
        if b.is_ascii_uppercase() {
            if !col_overflow {
                col_val = col_val * 26 + (b - b'A') as usize + 1;
                if col_val > MAX_COLUMNS {
                    col_overflow = true;
                }
            }
        } else if b.is_ascii_lowercase() {
            if !col_overflow {
                col_val = col_val * 26 + (b - b'a') as usize + 1;
                if col_val > MAX_COLUMNS {
                    col_overflow = true;
                }
            }
        } else if b.is_ascii_digit() {
            digit_count += 1;
            if digit_count <= 7 {
                row_val = row_val * 10 + (b - b'0') as usize;
            }
        }
    }

    let col_idx = if col_overflow {
        MAX_COLUMNS
    } else {
        col_val.saturating_sub(1)
    };

    let row_idx = if digit_count == 0 {
        0
    } else if digit_count > 7 {
        MAX_ROWS
    } else {
        row_val.saturating_sub(1).min(MAX_ROWS)
    };

    (col_idx, row_idx)
}

fn get_attribute<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    if attr.is_empty() {
        return None;
    }
    let bytes = tag.as_bytes();
    let mut pos = 0;
    while let Some(rel_idx) = tag[pos..].find(attr) {
        let idx = pos + rel_idx;
        let after_attr = idx + attr.len();
        let preceded_by_ws = idx > 0 && bytes[idx - 1].is_ascii_whitespace();
        let followed_by_eq = bytes.get(after_attr) == Some(&b'=');
        if preceded_by_ws && followed_by_eq {
            let val_part = &tag[after_attr + 1..];
            let quote = val_part.as_bytes().first().copied()?;
            if quote == b'"' || quote == b'\'' {
                let end_quote = val_part[1..].find(quote as char)?;
                return Some(&val_part[1..1 + end_quote]);
            }
            return None;
        }
        pos = idx + tag[idx..].chars().next().map_or(1, char::len_utf8);
    }
    None
}

fn inspect_csv_cell(cell: &str) -> (bool, usize) {
    let mut needs_quotes = false;
    let mut quote_count = 0usize;
    for &b in cell.as_bytes() {
        match b {
            b'"' => {
                needs_quotes = true;
                quote_count += 1;
            }
            b',' | b'\n' | b'\r' => {
                needs_quotes = true;
            }
            _ => {}
        }
    }
    let byte_len = if needs_quotes {
        2 + cell.len() + quote_count
    } else {
        cell.len()
    };
    (needs_quotes, byte_len)
}

fn csv_cell_byte_len(cell: &str) -> usize {
    inspect_csv_cell(cell).1
}

fn append_csv_cell(csv: &mut String, cell: &str, max_bytes: usize) -> bool {
    let (needs_quotes, needed) = inspect_csv_cell(cell);
    if csv.len().saturating_add(needed) > max_bytes {
        return false;
    }

    if needs_quotes {
        csv.push('"');
        for ch in cell.chars() {
            if ch == '"' {
                csv.push_str("\"\"");
            } else {
                csv.push(ch);
            }
        }
        csv.push('"');
    } else {
        csv.push_str(cell);
    }
    true
}

type SparseSheetRows = Vec<(usize, Vec<(usize, String)>)>;

fn parse_sheet_sparse_rows(
    xml: &str,
    shared_strings: &[String],
) -> Result<SparseSheetRows, SheetBudgetError> {
    let mut rows: SparseSheetRows = Vec::new();
    let mut parsed_cells: usize = 0;
    let mut parsed_value_bytes: usize = 0;
    let mut pos = 0;

    while let Some(row_start) = xml[pos..].find("<row") {
        let abs_row_start = pos + row_start;
        let row_tag_end = match xml[abs_row_start..].find('>') {
            Some(idx) => abs_row_start + idx + 1,
            None => break,
        };

        let row_end = match xml[abs_row_start..].find("</row>") {
            Some(idx) => abs_row_start + idx + 6,
            None => break,
        };

        let row_tag = &xml[abs_row_start..row_tag_end];
        let row_body = &xml[row_tag_end..row_end];

        let row_num = get_attribute(row_tag, "r")
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .map(row_number_to_index);
        if row_num.is_some_and(|r| r >= MAX_ROWS) {
            pos = row_end;
            continue;
        }

        let mut row_cells: Vec<(usize, String)> = Vec::new();
        let mut cell_pos = 0;
        let mut curr_col = 0;

        while let Some(c_start) = row_body[cell_pos..].find("<c") {
            let abs_c_start = cell_pos + c_start;
            let c_tag_end = match row_body[abs_c_start..].find('>') {
                Some(idx) => abs_c_start + idx + 1,
                None => break,
            };

            let c_tag = &row_body[abs_c_start..c_tag_end];
            let is_self_closing = c_tag.ends_with("/>");

            let (col_idx, derived_row) = if let Some(r_attr) = get_attribute(c_tag, "r") {
                let (c, r) = parse_cell_ref(r_attr);
                curr_col = c + 1;
                (c, Some(r))
            } else {
                let c = curr_col;
                curr_col += 1;
                (c, None)
            };

            let cell_type = get_attribute(c_tag, "t").unwrap_or("");

            let cell_val = if is_self_closing {
                cell_pos = c_tag_end;
                String::new()
            } else {
                let c_close_rel = match row_body[c_tag_end..].find("</c>") {
                    Some(idx) => idx,
                    None => break,
                };
                let c_close_start = c_tag_end + c_close_rel;
                let cell_inner = &row_body[c_tag_end..c_close_start];
                cell_pos = c_close_start + 4;

                if cell_type == "s" {
                    if let Some(v_start) = cell_inner.find("<v>") {
                        let val_start = v_start + 3;
                        if let Some(v_end) = cell_inner[val_start..].find("</v>") {
                            let idx_str = &cell_inner[val_start..val_start + v_end];
                            if let Ok(s_idx) = idx_str.trim().parse::<usize>() {
                                shared_strings.get(s_idx).cloned().unwrap_or_default()
                            } else {
                                String::new()
                            }
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    }
                } else if cell_type == "inlineStr" || cell_type == "str" {
                    if let Some(t_start) = cell_inner.find("<t") {
                        if let Some(tag_close) = cell_inner[t_start..].find('>') {
                            let val_start = t_start + tag_close + 1;
                            if let Some(t_end) = cell_inner[val_start..].find("</t>") {
                                unescape_xml(&cell_inner[val_start..val_start + t_end]).into_owned()
                            } else {
                                String::new()
                            }
                        } else {
                            String::new()
                        }
                    } else if let Some(v_start) = cell_inner.find("<v>") {
                        let val_start = v_start + 3;
                        if let Some(v_end) = cell_inner[val_start..].find("</v>") {
                            unescape_xml(&cell_inner[val_start..val_start + v_end]).into_owned()
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    }
                } else if cell_type == "b" {
                    if let Some(v_start) = cell_inner.find("<v>") {
                        let val_start = v_start + 3;
                        if let Some(v_end) = cell_inner[val_start..].find("</v>") {
                            let b_val = cell_inner[val_start..val_start + v_end].trim();
                            if b_val == "1" || b_val.eq_ignore_ascii_case("true") {
                                "TRUE".to_owned()
                            } else {
                                "FALSE".to_owned()
                            }
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    }
                } else {
                    // Default numeric / formula cached value
                    if let Some(v_start) = cell_inner.find("<v>") {
                        let val_start = v_start + 3;
                        if let Some(v_end) = cell_inner[val_start..].find("</v>") {
                            unescape_xml(cell_inner[val_start..val_start + v_end].trim())
                                .into_owned()
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    }
                }
            };

            if col_idx >= MAX_COLUMNS || derived_row.is_some_and(|r| r >= MAX_ROWS) {
                continue;
            }
            parsed_cells = parsed_cells.saturating_add(1);
            parsed_value_bytes = parsed_value_bytes.saturating_add(cell_val.len());
            if parsed_cells > MAX_TOTAL_CELLS {
                return Err(SheetBudgetError::TooManyCells);
            }
            if parsed_value_bytes > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            row_cells.push((col_idx, cell_val));
        }

        let explicit_row_idx = row_num.unwrap_or(rows.len());
        if rows.len() >= MAX_TOTAL_CELLS {
            return Err(SheetBudgetError::TooManyCells);
        }
        rows.push((explicit_row_idx, row_cells));
        pos = row_end;
    }

    rows.sort_by_key(|(r, _)| *r);
    Ok(rows)
}

pub fn try_parse_sheet_xml(
    xml: &str,
    shared_strings: &[String],
) -> Result<Vec<Vec<String>>, SheetBudgetError> {
    let rows = parse_sheet_sparse_rows(xml, shared_strings)?;

    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let mut result_matrix: Vec<Vec<String>> = Vec::new();
    let mut total_cells: usize = 0;
    let mut total_csv_bytes: usize = 0;

    for (r_idx, cells) in rows {
        let empty_rows = r_idx.saturating_sub(result_matrix.len());
        if empty_rows > 0 {
            total_cells = total_cells.saturating_add(empty_rows);
            let empty_newlines = if result_matrix.is_empty() {
                empty_rows.saturating_sub(1)
            } else {
                empty_rows
            };
            total_csv_bytes = total_csv_bytes.saturating_add(empty_newlines);
            if total_cells > MAX_TOTAL_CELLS {
                return Err(SheetBudgetError::TooManyCells);
            }
            if total_csv_bytes > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            for _ in 0..empty_rows {
                result_matrix.push(Vec::new());
            }
        }

        let row_width = cells.iter().map(|(c, _)| c + 1).max().unwrap_or(0);
        let row_cell_cost = row_width.max(1);
        total_cells = total_cells.saturating_add(row_cell_cost);
        if !result_matrix.is_empty() {
            total_csv_bytes = total_csv_bytes.saturating_add(1);
        }
        total_csv_bytes = total_csv_bytes.saturating_add(row_width.saturating_sub(1));
        if total_cells > MAX_TOTAL_CELLS {
            return Err(SheetBudgetError::TooManyCells);
        }
        if total_csv_bytes > MAX_CSV_OUTPUT_BYTES {
            return Err(SheetBudgetError::OutputTooLarge);
        }

        let mut row_vec = Vec::with_capacity(row_width);
        for (c_idx, val) in cells {
            while row_vec.len() < c_idx {
                row_vec.push(String::new());
            }
            if row_vec.len() == c_idx {
                row_vec.push(val);
            } else {
                row_vec[c_idx] = val;
            }
        }

        for cell in &row_vec {
            total_csv_bytes = total_csv_bytes.saturating_add(csv_cell_byte_len(cell));
            if total_csv_bytes > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
        }

        result_matrix.push(row_vec);
    }

    Ok(result_matrix)
}

pub fn parse_sheet_xml(xml: &str, shared_strings: &[String]) -> Vec<Vec<String>> {
    try_parse_sheet_xml(xml, shared_strings).unwrap_or_default()
}

/// Streams a worksheet directly from sorted sparse rows into bounded CSV text without
/// materializing a dense `Vec<Vec<String>>`. Returns [`SheetBudgetError`] if either
/// [`MAX_TOTAL_CELLS`] or [`MAX_CSV_OUTPUT_BYTES`] is exceeded.
pub fn try_parse_sheet_xml_to_csv(
    xml: &str,
    shared_strings: &[String],
) -> Result<String, SheetBudgetError> {
    let rows = parse_sheet_sparse_rows(xml, shared_strings)?;

    if rows.is_empty() {
        return Ok(String::new());
    }

    let mut csv = String::new();
    let mut current_row: usize = 0;
    let mut total_cells: usize = 0;

    for (r_idx, mut cells) in rows {
        let empty_rows = r_idx.saturating_sub(current_row);
        if empty_rows > 0 {
            total_cells = total_cells.saturating_add(empty_rows);
            let empty_newlines = if current_row == 0 {
                empty_rows.saturating_sub(1)
            } else {
                empty_rows
            };
            if total_cells > MAX_TOTAL_CELLS {
                return Err(SheetBudgetError::TooManyCells);
            }
            if csv.len().saturating_add(empty_newlines) > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            for _ in 0..empty_newlines {
                csv.push('\n');
            }
            current_row = r_idx;
        }

        let row_width = cells.iter().map(|(c, _)| c + 1).max().unwrap_or(0);
        total_cells = total_cells.saturating_add(row_width.max(1));
        if total_cells > MAX_TOTAL_CELLS {
            return Err(SheetBudgetError::TooManyCells);
        }

        if current_row > 0 {
            if csv.len().saturating_add(1) > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            csv.push('\n');
        }

        cells.sort_by_key(|(c, _)| *c);
        let mut col: usize = 0;
        for (idx, (c_idx, val)) in cells.iter().enumerate() {
            if cells
                .get(idx + 1)
                .is_some_and(|(next_c, _)| *next_c == *c_idx)
            {
                continue;
            }
            let commas = if col == 0 {
                *c_idx
            } else {
                c_idx.saturating_sub(col) + 1
            };
            if commas > 0 {
                if csv.len().saturating_add(commas) > MAX_CSV_OUTPUT_BYTES {
                    return Err(SheetBudgetError::OutputTooLarge);
                }
                for _ in 0..commas {
                    csv.push(',');
                }
            }
            if !append_csv_cell(&mut csv, val, MAX_CSV_OUTPUT_BYTES) {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            col = c_idx + 1;
        }

        current_row += 1;
    }

    Ok(csv)
}

/// Streams a worksheet directly from sorted sparse rows into bounded CSV text without
/// materializing a dense `Vec<Vec<String>>`. Returns an empty `String` if either
/// [`MAX_TOTAL_CELLS`] or [`MAX_CSV_OUTPUT_BYTES`] is exceeded.
pub fn parse_sheet_xml_to_csv(xml: &str, shared_strings: &[String]) -> String {
    try_parse_sheet_xml_to_csv(xml, shared_strings).unwrap_or_default()
}

pub fn try_parse_spreadsheetml_or_html(text: &str) -> Result<Vec<Vec<String>>, SheetBudgetError> {
    let mut matrix = Vec::new();
    let lower = text.to_ascii_lowercase();
    let is_html = lower.contains("<table") || lower.contains("<tr");

    let row_tag_open = if is_html { "<tr" } else { "<row" };
    let row_tag_close = if is_html { "</tr>" } else { "</row>" };
    let cell_tag_open = if is_html { "<td" } else { "<cell" };
    let cell_tag_close = if is_html { "</td>" } else { "</cell>" };

    let mut total_cells: usize = 0;
    let mut total_csv_bytes: usize = 0;
    let mut pos = 0;
    while let Some(r_start) = lower[pos..].find(row_tag_open) {
        let abs_r_start = pos + r_start;
        let r_end = match lower[abs_r_start..].find(row_tag_close) {
            Some(idx) => abs_r_start + idx + row_tag_close.len(),
            None => break,
        };

        let row_body = &text[abs_r_start..r_end];
        let mut row_cells = Vec::new();
        let mut cell_pos = 0;

        let lower_body = row_body.to_ascii_lowercase();
        while let Some(c_start) = lower_body[cell_pos..].find(cell_tag_open) {
            let abs_c_start = cell_pos + c_start;
            let c_open_end = match lower_body[abs_c_start..].find('>') {
                Some(idx) => abs_c_start + idx + 1,
                None => break,
            };

            let c_close_rel = match lower_body[c_open_end..].find(cell_tag_close) {
                Some(idx) => idx,
                None => break,
            };
            let c_close_start = c_open_end + c_close_rel;

            let cell_inner = &row_body[c_open_end..c_close_start];

            // Extract plain text inside cell, stripping inner tags
            let mut val = String::new();
            let mut in_tag = false;
            for ch in cell_inner.chars() {
                if ch == '<' {
                    in_tag = true;
                } else if ch == '>' {
                    in_tag = false;
                } else if !in_tag {
                    val.push(ch);
                }
            }

            let cell_text = unescape_xml(val.trim()).into_owned();
            total_cells = total_cells.saturating_add(1);
            let sep_bytes = if row_cells.is_empty() {
                usize::from(!matrix.is_empty())
            } else {
                1
            };
            total_csv_bytes = total_csv_bytes
                .saturating_add(sep_bytes)
                .saturating_add(csv_cell_byte_len(&cell_text));
            if total_cells > MAX_TOTAL_CELLS {
                return Err(SheetBudgetError::TooManyCells);
            }
            if total_csv_bytes > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }

            row_cells.push(cell_text);
            cell_pos = c_close_start + cell_tag_close.len();
        }

        if !row_cells.is_empty() {
            matrix.push(row_cells);
        }
        pos = r_end;
    }

    Ok(matrix)
}

pub fn parse_spreadsheetml_or_html(text: &str) -> Vec<Vec<String>> {
    try_parse_spreadsheetml_or_html(text).unwrap_or_default()
}

pub fn try_format_matrix_to_csv(matrix: &[Vec<String>]) -> Result<String, SheetBudgetError> {
    let mut csv = String::new();
    for (r_idx, row) in matrix.iter().enumerate() {
        if r_idx > 0 {
            if csv.len().saturating_add(1) > MAX_CSV_OUTPUT_BYTES {
                return Err(SheetBudgetError::OutputTooLarge);
            }
            csv.push('\n');
        }
        for (c_idx, cell) in row.iter().enumerate() {
            if c_idx > 0 {
                if csv.len().saturating_add(1) > MAX_CSV_OUTPUT_BYTES {
                    return Err(SheetBudgetError::OutputTooLarge);
                }
                csv.push(',');
            }
            if !append_csv_cell(&mut csv, cell, MAX_CSV_OUTPUT_BYTES) {
                return Err(SheetBudgetError::OutputTooLarge);
            }
        }
    }
    Ok(csv)
}

pub fn format_matrix_to_csv(matrix: &[Vec<String>]) -> String {
    try_format_matrix_to_csv(matrix).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_a_cell_past_the_last_excel_column() {
        // ZZZZZZ1 is column 321,272,406: padding a row out to it would need gigabytes (#1584).
        let xml = r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>kept</t></is></c><c r="ZZZZZZ1" t="inlineStr"><is><t>far</t></is></c></row></sheetData></worksheet>"#;
        let matrix = parse_sheet_xml(xml, &[]);
        assert_eq!(matrix, vec![vec![String::from("kept")]]);
        assert_eq!(col_letters_to_index("XFD"), MAX_COLUMNS - 1);
        assert_eq!(col_letters_to_index("XFE"), MAX_COLUMNS);
        assert_eq!(col_letters_to_index("ZZZZZZZZZZZZZZZZ"), MAX_COLUMNS);
    }

    #[test]
    fn keeps_the_last_excel_column() {
        let xml = r#"<worksheet><sheetData><row r="1"><c r="XFD1"><v>1</v></c></row></sheetData></worksheet>"#;
        let matrix = parse_sheet_xml(xml, &[]);
        assert_eq!(matrix.len(), 1);
        assert_eq!(matrix[0].len(), MAX_COLUMNS);
        assert_eq!(matrix[0][MAX_COLUMNS - 1], "1");
    }

    #[test]
    fn skips_rows_past_the_last_excel_row() {
        let xml = r#"<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="3000000"><c r="A3000000"><v>2</v></c></row><row r="2"><c r="A99999999999999999999999"><v>3</v></c></row></sheetData></worksheet>"#;
        let matrix = parse_sheet_xml(xml, &[]);
        assert_eq!(matrix, vec![vec![String::from("1")], Vec::new()]);
        assert_eq!(parse_cell_ref("A1048576"), (0, MAX_ROWS - 1));
        assert_eq!(parse_cell_ref("A1048577"), (0, MAX_ROWS));
    }

    #[test]
    fn unescapes_xml_entities() {
        assert_eq!(
            unescape_xml("Foo &amp; Bar &lt;Baz&gt; &quot;Qux&quot;"),
            "Foo & Bar <Baz> \"Qux\""
        );
        assert_eq!(unescape_xml("Hex &#x41; Dec &#66;"), "Hex A Dec B");
    }

    #[test]
    fn parses_shared_strings_xml() {
        let xml = "<sst><si><t>Hello</t></si><si><r><t>World</t></r></si></sst>";
        let strings = parse_shared_strings(xml);
        assert_eq!(strings, vec!["Hello", "World"]);
    }

    #[test]
    fn parses_sheet_xml_matrix() {
        let shared = vec!["Col 1".to_string(), "Col 2".to_string()];
        let xml = r#"<worksheet><sheetData>
            <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
            <row r="2"><c r="A2"><v>123</v></c><c r="B2" t="b"><v>1</v></c></row>
        </sheetData></worksheet>"#;
        let matrix = parse_sheet_xml(xml, &shared);
        assert_eq!(matrix.len(), 2);
        assert_eq!(matrix[0], vec!["Col 1", "Col 2"]);
        assert_eq!(matrix[1], vec!["123", "TRUE"]);
    }

    #[test]
    fn formats_csv_escaping_special_chars() {
        let matrix = vec![
            vec!["Header,1".to_string(), "Header \"2\"".to_string()],
            vec!["Line 1\nLine 2".to_string(), "Normal".to_string()],
        ];
        let csv = format_matrix_to_csv(&matrix);
        assert_eq!(
            csv,
            "\"Header,1\",\"Header \"\"2\"\"\"\n\"Line 1\nLine 2\",Normal"
        );
    }

    #[test]
    fn rejects_sparse_multi_row_xfd_expansion_dos() {
        let mut xml = String::from("<worksheet><sheetData>");
        for r in 1..=1500 {
            xml.push_str(&alloc::format!(
                r#"<row r="{r}"><c r="XFD{r}"><v>1</v></c></row>"#
            ));
        }
        xml.push_str("</sheetData></worksheet>");

        assert!(
            parse_sheet_xml(&xml, &[]).is_empty(),
            "1500 sparse rows at column XFD must abort when exceeding MAX_TOTAL_CELLS"
        );
        assert!(
            parse_sheet_xml_to_csv(&xml, &[]).is_empty(),
            "Streaming CSV parser must abort when 1500 sparse XFD rows exceed budget"
        );
    }

    #[test]
    fn rejects_high_single_row_number_without_allocating_leading_rows() {
        let xml = r#"<worksheet><sheetData><row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData></worksheet>"#;
        assert!(
            parse_sheet_xml(xml, &[]).is_empty(),
            "High single-row number r=1048576 must abort without allocating >1M empty rows"
        );
        assert!(
            parse_sheet_xml_to_csv(xml, &[]).is_empty(),
            "Streaming CSV parser must abort on r=1048576 without emitting >1M newlines"
        );
    }

    #[test]
    fn rejects_oversized_spreadsheetml_and_html_output() {
        // Build an HTML table whose cell text exceeds MAX_CSV_OUTPUT_BYTES (2 MiB).
        let big_cell = "x".repeat(MAX_CSV_OUTPUT_BYTES + 1);
        let html = alloc::format!("<table><tr><td>{big_cell}</td></tr></table>");
        assert!(
            parse_spreadsheetml_or_html(&html).is_empty(),
            "HTML table exceeding MAX_CSV_OUTPUT_BYTES must return empty matrix"
        );

        let xml_sheet = alloc::format!(
            "<Workbook><Worksheet><Table><Row><Cell><Data>{big_cell}</Data></Cell></Row></Table></Worksheet></Workbook>"
        );
        assert!(
            parse_spreadsheetml_or_html(&xml_sheet).is_empty(),
            "SpreadsheetML exceeding MAX_CSV_OUTPUT_BYTES must return empty matrix"
        );
    }

    #[test]
    fn streams_last_excel_column_single_row_within_budget() {
        let xml = r#"<worksheet><sheetData><row r="1"><c r="XFD1"><v>1</v></c></row></sheetData></worksheet>"#;
        let csv = parse_sheet_xml_to_csv(xml, &[]);
        assert_eq!(csv.len(), MAX_COLUMNS);
        assert!(csv.ends_with(",1"));
        assert_eq!(csv.bytes().filter(|&b| b == b',').count(), MAX_COLUMNS - 1);
    }

    #[test]
    fn distinguishes_cell_budget_boundary_at_and_just_over_max_total_cells() {
        // Column NTP is 0-based index 9_999 (width 10_000).
        // 50 rows x 10_000 cells = 500_000 (exact MAX_TOTAL_CELLS), ~500 KB CSV (< 2 MiB).
        assert_eq!(col_letters_to_index("NTP"), 9_999);
        let mut at_limit = String::from("<worksheet><sheetData>");
        for r in 1..=50 {
            at_limit.push_str(&alloc::format!(
                r#"<row r="{r}"><c r="NTP{r}"><v>1</v></c></row>"#
            ));
        }
        let mut just_over = at_limit.clone();
        at_limit.push_str("</sheetData></worksheet>");
        just_over.push_str(r#"<row r="51"><c r="A51"><v>1</v></c></row></sheetData></worksheet>"#);

        let ok_csv = try_parse_sheet_xml_to_csv(&at_limit, &[])
            .expect("sheet at exact MAX_TOTAL_CELLS should parse");
        assert_eq!(ok_csv.lines().count(), 50);

        assert_eq!(
            try_parse_sheet_xml_to_csv(&just_over, &[]),
            Err(SheetBudgetError::TooManyCells),
            "sheet at MAX_TOTAL_CELLS + 1 must report TooManyCells"
        );
    }

    #[test]
    fn distinguishes_csv_byte_budget_boundary_at_and_just_over_max_csv_output_bytes() {
        let at_limit_val = "a".repeat(MAX_CSV_OUTPUT_BYTES);
        let at_limit_xml = alloc::format!(
            r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>{at_limit_val}</t></is></c></row></sheetData></worksheet>"#
        );
        let ok_csv = try_parse_sheet_xml_to_csv(&at_limit_xml, &[])
            .expect("sheet at exact MAX_CSV_OUTPUT_BYTES should parse");
        assert_eq!(ok_csv.len(), MAX_CSV_OUTPUT_BYTES);

        let just_over_val = "a".repeat(MAX_CSV_OUTPUT_BYTES + 1);
        let just_over_xml = alloc::format!(
            r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>{just_over_val}</t></is></c></row></sheetData></worksheet>"#
        );
        assert_eq!(
            try_parse_sheet_xml_to_csv(&just_over_xml, &[]),
            Err(SheetBudgetError::OutputTooLarge),
            "sheet at MAX_CSV_OUTPUT_BYTES + 1 must report OutputTooLarge"
        );
    }

    #[test]
    fn get_attribute_extracts_double_and_single_quoted_values() {
        assert_eq!(get_attribute(r#"<row r="1">"#, "r"), Some("1"));
        assert_eq!(get_attribute(r#"<c r="A1" t="s">"#, "t"), Some("s"));
        assert_eq!(get_attribute("<c r='B2' t='inlineStr'>", "r"), Some("B2"));
        assert_eq!(
            get_attribute("<c r='B2' t='inlineStr'>", "t"),
            Some("inlineStr")
        );
        assert_eq!(get_attribute(r#"<c r="">"#, "r"), Some(""));
        assert_eq!(get_attribute("<c\tr=\"C3\"\nt='b'>", "r"), Some("C3"));
        assert_eq!(get_attribute("<c\tr=\"C3\"\nt='b'>", "t"), Some("b"));
    }

    #[test]
    fn get_attribute_handles_missing_malformed_and_non_quote_delimiters() {
        assert_eq!(get_attribute(r#"<c r="A1">"#, "t"), None);
        assert_eq!(get_attribute(r#"<c r="A1">"#, ""), None);
        assert_eq!(get_attribute(r#"r="1""#, "r"), None);
        // Unclosed quotes must return None without panicking.
        assert_eq!(get_attribute(r#"<c r="A1>"#, "r"), None);
        assert_eq!(get_attribute("<c r='A1>", "r"), None);
        // Non-quote delimiters or end-of-tag immediately after '='.
        assert_eq!(get_attribute("<c r=A1>", "r"), None);
        assert_eq!(get_attribute("<c r=>", "r"), None);
        assert_eq!(get_attribute("<c r=", "r"), None);
        assert_eq!(get_attribute("<c r", "r"), None);
    }

    #[test]
    fn get_attribute_ignores_suffix_collisions_and_scans_ahead() {
        assert_eq!(get_attribute(r#"<row customr="9" r="2">"#, "r"), Some("2"));
        assert_eq!(get_attribute(r#"<c format="1" t="s">"#, "t"), Some("s"));
        assert_eq!(get_attribute(r#"<row customr="9">"#, "r"), None);
        assert_eq!(get_attribute(r#"<c format="1">"#, "t"), None);
        // Multi-byte UTF-8 before the target attribute must not break slicing.
        assert_eq!(
            get_attribute(r#"<c label="café" customr="9" r="D4">"#, "r"),
            Some("D4")
        );
    }

    #[test]
    fn handles_malformed_sheet_cell_closing_tags_without_panicking() {
        let xml = r#"<worksheet><sheetData><row r="1"><c</c></row><row r="2"><c r="A2"><v>42</v></c></row></sheetData></worksheet>"#;
        let matrix = parse_sheet_xml(xml, &[]);
        assert_eq!(matrix, vec![Vec::<String>::new(), vec![String::from("42")]]);
        assert_eq!(parse_sheet_xml_to_csv(xml, &[]), "\n42");
    }

    #[test]
    fn handles_malformed_html_and_spreadsheetml_cell_tags_without_panicking() {
        let html = "<table><tr><td</td></tr><tr><td>ok</td></tr></table>";
        assert_eq!(
            parse_spreadsheetml_or_html(html),
            vec![vec![String::from("ok")]]
        );

        let spreadsheetml = "<Workbook><Worksheet><Row><Cell</Cell></Row><Row><Cell><Data>ok</Data></Cell></Row></Worksheet></Workbook>";
        assert_eq!(
            parse_spreadsheetml_or_html(spreadsheetml),
            vec![vec![String::from("ok")]]
        );
    }

    #[test]
    fn parses_html_and_spreadsheetml_with_non_ascii_case_folding_chars() {
        // U+0130 ('İ') expands in UTF-8 under Unicode to_lowercase() (2 -> 3 bytes),
        // and U+212A ('K', Kelvin sign) shrinks (3 -> 1 byte).
        let html = "<TABLE><TR><TD>İSTANBUL</TD><TD>300K</TD></TR><TR><TD>İzmir</TD><TD>Kelvin</TD></TR></TABLE>";
        assert_eq!(
            parse_spreadsheetml_or_html(html),
            vec![
                vec![String::from("İSTANBUL"), String::from("300K")],
                vec![String::from("İzmir"), String::from("Kelvin")],
            ]
        );

        let spreadsheetml = "<Workbook><Worksheet><Row><Cell><Data>İSTANBUL</Data></Cell><Cell><Data>300K</Data></Cell></Row></Worksheet></Workbook>";
        assert_eq!(
            parse_spreadsheetml_or_html(spreadsheetml),
            vec![vec![String::from("İSTANBUL"), String::from("300K")]]
        );
    }

    #[test]
    fn unescape_xml_borrows_when_no_ampersand_present() {
        assert!(matches!(
            unescape_xml("Plain cell text 123"),
            Cow::Borrowed("Plain cell text 123")
        ));
        assert!(matches!(unescape_xml(""), Cow::Borrowed("")));
        assert!(matches!(unescape_xml("A &amp; B"), Cow::Owned(ref s) if s == "A & B"));
    }

    #[test]
    fn parse_cell_ref_handles_bounds_case_and_malformed_inputs() {
        assert_eq!(parse_cell_ref(""), (0, 0));
        assert_eq!(parse_cell_ref("A1"), (0, 0));
        assert_eq!(parse_cell_ref("a1"), (0, 0));
        assert_eq!(parse_cell_ref("$AA$10"), (26, 9));
        assert_eq!(
            parse_cell_ref("XFD1048576"),
            (MAX_COLUMNS - 1, MAX_ROWS - 1)
        );
        assert_eq!(parse_cell_ref("XFE1048577"), (MAX_COLUMNS, MAX_ROWS));
        assert_eq!(parse_cell_ref("ZZZZZZZZ1"), (MAX_COLUMNS, 0));
        assert_eq!(parse_cell_ref("A0"), (0, 0));
        assert_eq!(parse_cell_ref("A00000001"), (0, MAX_ROWS));
        assert_eq!(parse_cell_ref("A99999999999999999999999"), (0, MAX_ROWS));
        assert_eq!(parse_cell_ref("123"), (0, 122));
        assert_eq!(parse_cell_ref("BC"), (54, 0));
    }
}
