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
use alloc::borrow::ToOwned;
use alloc::string::String;
use alloc::vec::Vec;

pub fn unescape_xml(input: &str) -> String {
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
                        let num_str = s.get(1..).unwrap_or("");
                        let code = if num_str.starts_with('x') || num_str.starts_with('X') {
                            num_str
                                .get(1..)
                                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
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
    out
}

pub fn parse_shared_strings(xml: &str) -> Vec<String> {
    let mut strings = Vec::new();
    let mut pos = 0;

    while let Some(si_start) = xml.get(pos..).and_then(|s| s.find("<si")) {
        let abs_start = pos + si_start;
        let Some(si_tag_close) = xml.get(abs_start..).and_then(|s| s.find('>')) else {
            break;
        };
        let si_tag_end = abs_start + si_tag_close + 1;
        let Some(si_tag) = xml.get(abs_start..si_tag_end) else {
            break;
        };
        if si_tag.ends_with("/>") {
            strings.push(String::new());
            pos = si_tag_end;
            continue;
        }

        let Some(si_end_rel) = xml.get(si_tag_end..).and_then(|s| s.find("</si>")) else {
            break;
        };
        let body_end = si_tag_end + si_end_rel;
        let abs_end = body_end + 5;
        let Some(block) = xml.get(si_tag_end..body_end) else {
            break;
        };

        let mut val = String::new();
        let mut t_pos = 0;
        while let Some(t_open) = block.get(t_pos..).and_then(|s| s.find("<t")) {
            let open_idx = t_pos + t_open;
            let Some(tag_close) = block.get(open_idx..).and_then(|s| s.find('>')) else {
                break;
            };
            let content_start = open_idx + tag_close + 1;
            if block
                .get(open_idx..content_start)
                .is_some_and(|tag| tag.ends_with("/>"))
            {
                t_pos = content_start;
                continue;
            }
            let Some(t_end_rel) = block.get(content_start..).and_then(|s| s.find("</t>")) else {
                break;
            };
            let content_end = content_start + t_end_rel;
            let Some(text) = block.get(content_start..content_end) else {
                break;
            };
            val.push_str(&unescape_xml(text));
            t_pos = content_end + 4;
        }

        strings.push(val);
        pos = abs_end;
    }

    strings
}

/// Excel's sheet limits: 16,384 columns (A to XFD) and 1,048,576 rows. A reference past them can
/// only come from a crafted file, and padding a row or the sheet out to it would exhaust memory
/// (#1584), so such cells and rows are skipped.
pub const MAX_COLUMNS: usize = 16_384;
pub const MAX_ROWS: usize = 1_048_576;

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
    let letters: String = r_attr.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    let digits: String = r_attr.chars().filter(|c| c.is_ascii_digit()).collect();

    let col_idx = if !letters.is_empty() {
        col_letters_to_index(&letters)
    } else {
        0
    };

    let row_idx = if !digits.is_empty() {
        row_number_to_index(&digits)
    } else {
        0
    };

    (col_idx, row_idx)
}

fn get_attribute<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let pattern = alloc::format!("{}=", attr);
    if let Some(idx) = tag.find(&pattern) {
        let val_part = tag.get(idx + pattern.len()..)?;
        let quote = val_part.chars().next()?;
        if quote == '"' || quote == '\'' {
            let rest = val_part.get(1..)?;
            let end_quote = rest.find(quote)?;
            return rest.get(..end_quote);
        }
    }
    None
}

fn extract_v_text(cell_inner: &str) -> Option<&str> {
    let v_start = cell_inner.find("<v>")?;
    let val_start = v_start + 3;
    let v_end = cell_inner.get(val_start..)?.find("</v>")?;
    cell_inner.get(val_start..val_start + v_end)
}

fn extract_t_text(cell_inner: &str) -> Option<&str> {
    let t_start = cell_inner.find("<t")?;
    let tag_close = cell_inner.get(t_start..)?.find('>')?;
    let val_start = t_start + tag_close + 1;
    if cell_inner
        .get(t_start..val_start)
        .is_some_and(|tag| tag.ends_with("/>"))
    {
        return Some("");
    }
    let t_end = cell_inner.get(val_start..)?.find("</t>")?;
    cell_inner.get(val_start..val_start + t_end)
}

pub fn parse_sheet_xml(xml: &str, shared_strings: &[String]) -> Vec<Vec<String>> {
    let mut rows: Vec<(usize, Vec<(usize, String)>)> = Vec::new();
    let mut pos = 0;

    while let Some(row_start) = xml.get(pos..).and_then(|s| s.find("<row")) {
        let abs_row_start = pos + row_start;
        let row_tag_end = match xml.get(abs_row_start..).and_then(|s| s.find('>')) {
            Some(idx) => abs_row_start + idx + 1,
            None => break,
        };

        let Some(row_tag) = xml.get(abs_row_start..row_tag_end) else {
            break;
        };
        if row_tag.ends_with("/>") {
            pos = row_tag_end;
            continue;
        }

        let row_body_end = match xml.get(row_tag_end..).and_then(|s| s.find("</row>")) {
            Some(idx) => row_tag_end + idx,
            None => break,
        };
        let row_end = row_body_end + 6;

        let Some(row_body) = xml.get(row_tag_end..row_body_end) else {
            break;
        };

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

        while let Some(c_start) = row_body.get(cell_pos..).and_then(|s| s.find("<c")) {
            let abs_c_start = cell_pos + c_start;
            let c_tag_end = match row_body.get(abs_c_start..).and_then(|s| s.find('>')) {
                Some(idx) => abs_c_start + idx + 1,
                None => break,
            };

            let Some(c_tag) = row_body.get(abs_c_start..c_tag_end) else {
                break;
            };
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
                let c_close_start = match row_body.get(c_tag_end..).and_then(|s| s.find("</c>")) {
                    Some(idx) => c_tag_end + idx,
                    None => break,
                };
                let c_end = c_close_start + 4;
                let Some(cell_inner) = row_body.get(c_tag_end..c_close_start) else {
                    break;
                };
                cell_pos = c_end;

                if cell_type == "s" {
                    extract_v_text(cell_inner)
                        .and_then(|idx_str| idx_str.trim().parse::<usize>().ok())
                        .and_then(|s_idx| shared_strings.get(s_idx).cloned())
                        .unwrap_or_default()
                } else if cell_type == "inlineStr" || cell_type == "str" {
                    extract_t_text(cell_inner)
                        .or_else(|| extract_v_text(cell_inner))
                        .map(unescape_xml)
                        .unwrap_or_default()
                } else if cell_type == "b" {
                    extract_v_text(cell_inner)
                        .map(|raw| {
                            let b_val = raw.trim();
                            if b_val == "1" || b_val.eq_ignore_ascii_case("true") {
                                "TRUE".to_owned()
                            } else {
                                "FALSE".to_owned()
                            }
                        })
                        .unwrap_or_default()
                } else {
                    // Default numeric / formula cached value
                    extract_v_text(cell_inner)
                        .map(|raw| unescape_xml(raw.trim()))
                        .unwrap_or_default()
                }
            };

            if col_idx >= MAX_COLUMNS || derived_row.is_some_and(|r| r >= MAX_ROWS) {
                continue;
            }
            row_cells.push((col_idx, cell_val));
        }

        let explicit_row_idx = row_num.unwrap_or(rows.len());
        rows.push((explicit_row_idx, row_cells));
        pos = row_end;
    }

    if rows.is_empty() {
        return Vec::new();
    }

    rows.sort_by_key(|(r, _)| *r);

    let mut result_matrix: Vec<Vec<String>> = Vec::new();
    for (r_idx, cells) in rows {
        while result_matrix.len() < r_idx {
            result_matrix.push(Vec::new());
        }

        let mut row_vec = Vec::new();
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
        result_matrix.push(row_vec);
    }

    result_matrix
}

pub fn parse_spreadsheetml_or_html(text: &str) -> Vec<Vec<String>> {
    let mut matrix = Vec::new();
    let lower = text.to_ascii_lowercase();
    let is_html = lower.contains("<table") || lower.contains("<tr");

    let row_tag_open = if is_html { "<tr" } else { "<row" };
    let row_tag_close = if is_html { "</tr>" } else { "</row>" };
    let cell_tag_open = if is_html { "<td" } else { "<cell" };
    let cell_tag_close = if is_html { "</td>" } else { "</cell>" };

    let mut pos = 0;
    while let Some(r_start) = lower.get(pos..).and_then(|s| s.find(row_tag_open)) {
        let abs_r_start = pos + r_start;
        let r_open_end = match lower.get(abs_r_start..).and_then(|s| s.find('>')) {
            Some(idx) => abs_r_start + idx + 1,
            None => break,
        };
        if lower
            .get(abs_r_start..r_open_end)
            .is_some_and(|tag| tag.ends_with("/>"))
        {
            pos = r_open_end;
            continue;
        }

        let r_body_end = match lower.get(r_open_end..).and_then(|s| s.find(row_tag_close)) {
            Some(idx) => r_open_end + idx,
            None => break,
        };
        let r_end = r_body_end + row_tag_close.len();

        let (Some(row_body), Some(lower_body)) = (
            text.get(r_open_end..r_body_end),
            lower.get(r_open_end..r_body_end),
        ) else {
            break;
        };
        let mut row_cells = Vec::new();
        let mut cell_pos = 0;

        while let Some(c_start) = lower_body
            .get(cell_pos..)
            .and_then(|s| s.find(cell_tag_open))
        {
            let abs_c_start = cell_pos + c_start;
            let c_open_end = match lower_body.get(abs_c_start..).and_then(|s| s.find('>')) {
                Some(idx) => abs_c_start + idx + 1,
                None => break,
            };
            if lower_body
                .get(abs_c_start..c_open_end)
                .is_some_and(|tag| tag.ends_with("/>"))
            {
                cell_pos = c_open_end;
                continue;
            }

            let c_close_start = match lower_body
                .get(c_open_end..)
                .and_then(|s| s.find(cell_tag_close))
            {
                Some(idx) => c_open_end + idx,
                None => break,
            };
            let c_end = c_close_start + cell_tag_close.len();

            let Some(cell_inner) = row_body.get(c_open_end..c_close_start) else {
                break;
            };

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

            row_cells.push(unescape_xml(val.trim()));
            cell_pos = c_end;
        }

        if !row_cells.is_empty() {
            matrix.push(row_cells);
        }
        pos = r_end;
    }

    matrix
}

pub fn format_matrix_to_csv(matrix: &[Vec<String>]) -> String {
    let mut csv = String::new();
    for (r_idx, row) in matrix.iter().enumerate() {
        if r_idx > 0 {
            csv.push('\n');
        }
        for (c_idx, cell) in row.iter().enumerate() {
            if c_idx > 0 {
                csv.push(',');
            }
            if cell.contains(',')
                || cell.contains('"')
                || cell.contains('\n')
                || cell.contains('\r')
            {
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
        }
    }
    csv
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
    fn handles_unicode_case_folding_in_html_and_spreadsheetml() {
        // U+0130 (İ), U+1E9E (ẞ), and U+212A (K) change UTF-8 byte length under to_lowercase().
        let html = "<table>\u{0130}<tr><td>\u{0130}stanbul</td><td>\u{1E9E}</td><td>\u{212A}elvin</td></tr></table>";
        let matrix = parse_spreadsheetml_or_html(html);
        assert_eq!(
            matrix,
            vec![vec![
                String::from("\u{0130}stanbul"),
                String::from("\u{1E9E}"),
                String::from("\u{212A}elvin"),
            ]]
        );

        let sml = "<Workbook><Row>\u{0130}<Cell><Data>\u{0130}nput</Data></Cell></Row></Workbook>";
        let sml_matrix = parse_spreadsheetml_or_html(sml);
        assert_eq!(sml_matrix, vec![vec![String::from("\u{0130}nput")]]);
    }

    #[test]
    fn handles_closing_tags_inside_attributes_without_panicking() {
        let html = r#"<table><tr><td a="</td>">marker</td></tr></table>"#;
        let html_matrix = parse_spreadsheetml_or_html(html);
        assert_eq!(html_matrix.len(), 1);
        assert_eq!(html_matrix[0].len(), 1);
        assert!(html_matrix[0][0].contains("marker"));

        let sheet = r#"<worksheet><sheetData><row r="1"><c r="A1" a="</c>"><v>1</v></c></row></sheetData></worksheet>"#;
        let sheet_matrix = parse_sheet_xml(sheet, &[]);
        assert_eq!(sheet_matrix, vec![vec![String::from("1")]]);

        let sheet_row_attr = r#"<worksheet><sheetData><row r="1" a="</row>"><c r="A1"><v>2</v></c></row></sheetData></worksheet>"#;
        let sheet_row_matrix = parse_sheet_xml(sheet_row_attr, &[]);
        assert_eq!(sheet_row_matrix, vec![vec![String::from("2")]]);

        let shared = r#"<sst><si a="</si>"><t>ok</t></si></sst>"#;
        let strings = parse_shared_strings(shared);
        assert_eq!(strings, vec![String::from("ok")]);
    }

    #[test]
    fn handles_self_closing_and_unclosed_tags_cleanly() {
        let html = "<table><tr/><tr><td/><td>kept</td><td unclosed></tr><tr unclosed></table>";
        let html_matrix = parse_spreadsheetml_or_html(html);
        assert_eq!(html_matrix, vec![vec![String::from("kept")]]);

        let sheet = r#"<worksheet><sheetData><row r="1"/><row r="2"><c r="A2"/><c r="B2"><v>9</v></c><c r="C2"></row></sheetData></worksheet>"#;
        let sheet_matrix = parse_sheet_xml(sheet, &[]);
        assert_eq!(sheet_matrix.len(), 2);
        assert_eq!(sheet_matrix[1], vec![String::from(""), String::from("9")]);

        let shared = "<sst><si/><si><t/><t>hi</t></si><si><t>unclosed</si></sst>";
        let strings = parse_shared_strings(shared);
        assert_eq!(
            strings,
            vec![String::from(""), String::from("hi"), String::from("")]
        );
    }
}
