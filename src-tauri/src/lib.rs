use serde::Serialize;
use serde_json::Value;
use std::{
    fs::File,
    io::{self, BufRead, BufReader},
    path::Path,
};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum LinePayload {
    Json { node: JsonNode },
    Empty,
    ParseError { message: String },
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LineResponse {
    pub line_number: u64,
    pub raw_line: String,
    pub payload: LinePayload,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutOfRange {
    pub requested_line: u64,
    pub total_lines: u64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ReadError {
    InvalidLineNumber,
    OutOfRange(OutOfRange),
    Io { message: String },
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum JsonNode {
    Object { children: Vec<ObjectEntry> },
    Array { children: Vec<JsonNode> },
    String { value: String },
    Number { raw: String },
    Boolean { value: bool },
    Null,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ObjectEntry {
    pub key: String,
    pub value: JsonNode,
}

#[tauri::command]
fn read_jsonl_line(path: String, line_number: u64) -> Result<LineResponse, ReadError> {
    read_line_at_path(path, line_number)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_jsonl_line])
        .run(tauri::generate_context!())
        .expect("failed to run JSONL Viewer");
}

fn read_line_at_path(path: impl AsRef<Path>, line_number: u64) -> Result<LineResponse, ReadError> {
    if line_number == 0 {
        return Err(ReadError::InvalidLineNumber);
    }

    let file = File::open(path).map_err(map_io_error)?;
    let mut reader = BufReader::new(file);
    let mut current_line = 0_u64;
    let mut buffer = String::new();

    loop {
        buffer.clear();
        let bytes_read = reader.read_line(&mut buffer).map_err(map_io_error)?;
        if bytes_read == 0 {
            return Err(ReadError::OutOfRange(OutOfRange {
                requested_line: line_number,
                total_lines: current_line,
            }));
        }

        current_line += 1;
        strip_line_ending(&mut buffer);

        if current_line == line_number {
            let raw_line = buffer.clone();
            return Ok(LineResponse {
                line_number,
                payload: parse_line_payload(&raw_line),
                raw_line,
            });
        }
    }
}

fn strip_line_ending(line: &mut String) {
    if line.ends_with('\n') {
        line.pop();
        if line.ends_with('\r') {
            line.pop();
        }
    }
}

fn parse_line_payload(raw_line: &str) -> LinePayload {
    if raw_line.is_empty() {
        return LinePayload::Empty;
    }

    match serde_json::from_str::<Value>(raw_line) {
        Ok(value) => LinePayload::Json {
            node: value_to_node(value),
        },
        Err(error) => LinePayload::ParseError {
            message: error.to_string(),
        },
    }
}

fn value_to_node(value: Value) -> JsonNode {
    match value {
        Value::Object(map) => JsonNode::Object {
            children: map
                .into_iter()
                .map(|(key, value)| ObjectEntry {
                    key,
                    value: value_to_node(value),
                })
                .collect(),
        },
        Value::Array(values) => JsonNode::Array {
            children: values.into_iter().map(value_to_node).collect(),
        },
        Value::String(value) => JsonNode::String { value },
        Value::Number(value) => JsonNode::Number {
            raw: value.to_string(),
        },
        Value::Bool(value) => JsonNode::Boolean { value },
        Value::Null => JsonNode::Null,
    }
}

fn map_io_error(error: io::Error) -> ReadError {
    let message = if error.kind() == io::ErrorKind::InvalidData {
        "文件不是有效的 UTF-8 文本".to_string()
    } else {
        error.to_string()
    };

    ReadError::Io { message }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;

    fn temp_jsonl(content: &[u8]) -> NamedTempFile {
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(content).unwrap();
        file
    }

    #[test]
    fn reads_first_line() {
        let file = temp_jsonl(br#"{"name":"Ada"}"#);

        let response = read_line_at_path(file.path(), 1).unwrap();

        assert_eq!(response.line_number, 1);
        assert_eq!(response.raw_line, r#"{"name":"Ada"}"#);
        assert!(matches!(response.payload, LinePayload::Json { .. }));
    }

    #[test]
    fn reads_middle_line() {
        let file = temp_jsonl(b"{\"a\":1}\n{\"b\":2}\n{\"c\":3}\n");

        let response = read_line_at_path(file.path(), 2).unwrap();

        assert_eq!(response.raw_line, r#"{"b":2}"#);
    }

    #[test]
    fn keeps_empty_lines_in_line_numbers() {
        let file = temp_jsonl(b"{\"a\":1}\n\n{\"c\":3}\n");

        let response = read_line_at_path(file.path(), 2).unwrap();

        assert_eq!(response.payload, LinePayload::Empty);
        assert_eq!(read_line_at_path(file.path(), 3).unwrap().raw_line, r#"{"c":3}"#);
    }

    #[test]
    fn strips_crlf_line_endings() {
        let file = temp_jsonl(b"{\"a\":1}\r\n{\"b\":2}\r\n");

        let response = read_line_at_path(file.path(), 1).unwrap();

        assert_eq!(response.raw_line, r#"{"a":1}"#);
    }

    #[test]
    fn reports_out_of_range_total_lines() {
        let file = temp_jsonl(b"{\"a\":1}\n{\"b\":2}\n");

        let error = read_line_at_path(file.path(), 3).unwrap_err();

        assert_eq!(
            error,
            ReadError::OutOfRange(OutOfRange {
                requested_line: 3,
                total_lines: 2
            })
        );
    }

    #[test]
    fn returns_parse_error_with_raw_line() {
        let file = temp_jsonl(b"{not json}\n");

        let response = read_line_at_path(file.path(), 1).unwrap();

        assert_eq!(response.raw_line, "{not json}");
        assert!(matches!(response.payload, LinePayload::ParseError { .. }));
    }

    #[test]
    fn preserves_large_number_text() {
        let file = temp_jsonl(b"{\"id\":9223372036854775807}\n");

        let response = read_line_at_path(file.path(), 1).unwrap();

        assert_eq!(
            response.payload,
            LinePayload::Json {
                node: JsonNode::Object {
                    children: vec![ObjectEntry {
                        key: "id".to_string(),
                        value: JsonNode::Number {
                            raw: "9223372036854775807".to_string()
                        }
                    }]
                }
            }
        );
    }

    #[test]
    fn preserves_object_order_and_array_children() {
        let file = temp_jsonl(br#"{"z":1,"a":[true,null]}"#);

        let response = read_line_at_path(file.path(), 1).unwrap();

        assert_eq!(
            response.payload,
            LinePayload::Json {
                node: JsonNode::Object {
                    children: vec![
                        ObjectEntry {
                            key: "z".to_string(),
                            value: JsonNode::Number {
                                raw: "1".to_string()
                            },
                        },
                        ObjectEntry {
                            key: "a".to_string(),
                            value: JsonNode::Array {
                                children: vec![
                                    JsonNode::Boolean { value: true },
                                    JsonNode::Null
                                ],
                            },
                        },
                    ],
                }
            }
        );
    }

    #[test]
    fn rejects_zero_line_number() {
        let file = temp_jsonl(b"{}\n");

        assert_eq!(
            read_line_at_path(file.path(), 0).unwrap_err(),
            ReadError::InvalidLineNumber
        );
    }
}
