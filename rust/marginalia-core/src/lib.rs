//! Rust port of Marginalia's pure text-grounding primitives.
//!
//! This crate deliberately has no runtime dependencies. The first migration
//! slice ports chunking, tokenization, and budget-based chunk selection while
//! leaving browser APIs and the UI in their existing application for now.

use std::collections::{HashMap, HashSet};

pub const CHUNK_SIZE: usize = 1_400;

const STOP_WORDS: &str = "a an the and or but if of to in on at by for with from as is are was were be been being this that these those it its into about over under than then so such not no do does did have has had will would can could should may might you your we our they their he she his her them what which who whom when where why how all any each more most other some very just also";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chunk {
    pub source_id: String,
    pub source_name: String,
    /// 1-based and stable for this request.
    pub source_index: usize,
    /// 1-based.
    pub chunk_index: usize,
    pub text: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceRecord {
    pub id: String,
    pub name: String,
    pub source_type: String,
    pub pages: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Message {
    pub role: String,
    pub content: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Citation {
    pub label: String,
    pub source_id: String,
    pub source_name: String,
    pub chunk_index: usize,
    pub quote: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatTurn {
    pub role: String,
    pub content: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuiltPrompt {
    pub turns: Vec<ChatTurn>,
    pub citations: Vec<Citation>,
    pub chunks_sent: usize,
    pub chunks_total: usize,
    pub chars_sent: usize,
}

pub struct ChatPromptInput<'a> {
    pub question: &'a str,
    pub history: &'a [Message],
    pub sources: &'a [SourceRecord],
    pub texts: &'a HashMap<String, String>,
    pub budget: usize,
    pub notebook_title: &'a str,
    pub notebook_description: Option<&'a str>,
    pub max_history: Option<usize>,
}

/// Count UTF-16 code units, matching JavaScript's `String.length`.
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Match JavaScript `String.trim()` for the whitespace commonly present in
/// imported source text. Rust and ECMAScript differ on a few historical
/// whitespace code points, so include ECMAScript's BOM explicitly.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// Normalize extracted document text, matching the application utility.
pub fn normalize_text(raw: &str) -> String {
    let normalized_lines = raw
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(|line| {
            let mut collapsed = String::with_capacity(line.len());
            let mut in_space = false;
            for ch in line.chars() {
                if matches!(ch, ' ' | '\t' | '\u{00a0}') {
                    if !in_space {
                        collapsed.push(' ');
                        in_space = true;
                    }
                } else {
                    collapsed.push(ch);
                    in_space = false;
                }
            }
            js_trim(&collapsed).to_owned()
        })
        .collect::<Vec<_>>()
        .join("\n");

    let mut output = String::with_capacity(normalized_lines.len());
    let mut newline_run = 0;
    for ch in normalized_lines.chars() {
        if ch == '\n' {
            newline_run += 1;
            if newline_run <= 2 {
                output.push(ch);
            }
        } else {
            newline_run = 0;
            output.push(ch);
        }
    }
    js_trim(&output).to_owned()
}

/// Split source text into paragraph-aligned chunks of approximately `size`
/// UTF-16 code units, preserving the original TypeScript chunking decisions.
pub fn chunk_text(text: &str, size: usize) -> Vec<String> {
    let mut paragraphs = Vec::new();
    let mut start = 0;
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            let run_start = i;
            while i < bytes.len() && bytes[i] == b'\n' {
                i += 1;
            }
            if i - run_start >= 2 {
                let p = js_trim(&text[start..run_start]);
                if !p.is_empty() {
                    paragraphs.push(p.to_owned());
                }
                start = i;
            }
        } else {
            i += 1;
        }
    }
    let p = js_trim(&text[start..]);
    if !p.is_empty() {
        paragraphs.push(p.to_owned());
    }

    let mut out = Vec::new();
    let mut current = String::new();
    let push = |current: &mut String, out: &mut Vec<String>| {
        let trimmed = js_trim(current);
        if !trimmed.is_empty() {
            out.push(trimmed.to_owned());
        }
        current.clear();
    };

    for paragraph in paragraphs {
        if js_len(&paragraph) > size {
            push(&mut current, &mut out);
            for sentence in split_sentences(&paragraph) {
                let joined_len = js_len(&current) + 1 + js_len(&sentence);
                if joined_len > size {
                    push(&mut current, &mut out);
                }
                if !current.is_empty() {
                    current.push(' ');
                }
                current.push_str(&sentence);
            }
            push(&mut current, &mut out);
            continue;
        }

        // The source implementation measures `current + "\n\n" + p`, even
        // when `current` is empty; preserve that boundary behavior.
        if js_len(&current) + 2 + js_len(&paragraph) > size {
            push(&mut current, &mut out);
        }
        if !current.is_empty() {
            current.push_str("\n\n");
        }
        current.push_str(&paragraph);
    }
    push(&mut current, &mut out);
    out
}

/// Split on sentence-ending punctuation followed by one or more whitespace
/// characters, matching `/(?<=[.!?])\s+/` without a regex dependency.
fn split_sentences(text: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut start = 0;
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0;
    while i < chars.len() {
        let (punct_at, punct) = chars[i];
        if matches!(punct, '.' | '!' | '?') && i + 1 < chars.len() && chars[i + 1].1.is_whitespace()
        {
            let mut after = i + 1;
            while after < chars.len() && chars[after].1.is_whitespace() {
                after += 1;
            }
            let boundary = if after < chars.len() {
                chars[after].0
            } else {
                text.len()
            };
            let sentence = js_trim(&text[start..punct_at + punct.len_utf8()]);
            if !sentence.is_empty() {
                result.push(sentence.to_owned());
            }
            start = boundary;
            i = after;
        } else {
            i += 1;
        }
    }
    let tail = js_trim(&text[start..]);
    if !tail.is_empty() {
        result.push(tail.to_owned());
    }
    result
}

/// Tokenize source or query text, excluding punctuation and common stop words.
pub fn tokenize(text: &str) -> Vec<String> {
    let stop: HashSet<&str> = STOP_WORDS.split(' ').collect();
    let normalized = text.to_lowercase();
    normalized
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| js_len(word) > 2 && !stop.contains(word))
        .map(str::to_owned)
        .collect()
}

/// Select relevant chunks within a text budget. If all text fits, preserve
/// input order and return every chunk. Otherwise rank by the same TF-IDF-style
/// score, then restore source/chunk document order for the result.
pub fn select_chunks(chunks: &[Chunk], query: &str, budget: usize) -> Vec<Chunk> {
    let total: usize = chunks.iter().map(|chunk| js_len(&chunk.text)).sum();
    if total <= budget {
        return chunks.to_vec();
    }

    let mut seen_query = HashSet::new();
    let query_terms: Vec<String> = tokenize(query)
        .into_iter()
        .filter(|term| seen_query.insert(term.clone()))
        .collect();

    let chunk_terms: Vec<Vec<String>> = chunks.iter().map(|c| tokenize(&c.text)).collect();
    let mut doc_freq: HashMap<String, usize> = HashMap::new();
    for terms in &chunk_terms {
        let unique: HashSet<&str> = terms.iter().map(String::as_str).collect();
        for term in unique {
            *doc_freq.entry(term.to_owned()).or_default() += 1;
        }
    }

    let n = chunks.len() as f64;
    let mut scored: Vec<(usize, f64)> = chunks
        .iter()
        .enumerate()
        .map(|(index, chunk)| {
            let terms = &chunk_terms[index];
            let mut tf: HashMap<&str, usize> = HashMap::new();
            for term in terms {
                *tf.entry(term).or_default() += 1;
            }
            let mut score = 0.0;
            for query_term in &query_terms {
                if let Some(&frequency) = tf.get(query_term.as_str()) {
                    let df = *doc_freq.get(query_term).unwrap_or(&1) as f64;
                    let idf = (1.0 + n / df).ln();
                    score += (frequency as f64 / ((terms.len() + 1) as f64).sqrt()) * idf;
                }
            }
            if chunk.chunk_index == 1 {
                score += 0.05;
            }
            (index, score)
        })
        .collect();

    // `sort_by` is stable, like modern JavaScript Array.prototype.sort.
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut selected = Vec::new();
    let mut used = 0usize;
    for (index, _) in scored {
        let chunk = &chunks[index];
        let length = js_len(&chunk.text);
        if used.saturating_add(length) > budget {
            continue;
        }
        selected.push(index);
        used += length;
        if (used as f64) > (budget as f64) * 0.98 {
            break;
        }
    }
    selected.sort_by_key(|&index| (chunks[index].source_index, chunks[index].chunk_index));
    selected
        .into_iter()
        .map(|index| chunks[index].clone())
        .collect()
}

/// Create stable source/chunk provenance labels, omitting empty source text.
pub fn build_chunks(sources: &[SourceRecord], texts: &HashMap<String, String>) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    for (source_offset, source) in sources.iter().enumerate() {
        let Some(text) = texts.get(&source.id) else {
            continue;
        };
        for (chunk_offset, text) in chunk_text(text, CHUNK_SIZE).into_iter().enumerate() {
            let source_index = source_offset + 1;
            let chunk_index = chunk_offset + 1;
            chunks.push(Chunk {
                source_id: source.id.clone(),
                source_name: source.name.clone(),
                source_index,
                chunk_index,
                text,
                label: format!("S{source_index}-{chunk_index}"),
            });
        }
    }
    chunks
}

/// Preserve JS `slice(0, 240)`'s UTF-16 budget without ever constructing an
/// invalid Rust string. At a split surrogate boundary, stop before the scalar.
fn js_slice_240(text: &str) -> String {
    let mut units = 0;
    let mut end = 0;
    for (index, ch) in text.char_indices() {
        let width = ch.len_utf16();
        if units + width > 240 {
            break;
        }
        units += width;
        end = index + ch.len_utf8();
    }
    text[..end].to_owned()
}

pub fn chunks_to_citations(chunks: &[Chunk]) -> Vec<Citation> {
    chunks
        .iter()
        .map(|chunk| Citation {
            label: chunk.label.clone(),
            source_id: chunk.source_id.clone(),
            source_name: chunk.source_name.clone(),
            chunk_index: chunk.chunk_index,
            quote: js_slice_240(&chunk.text),
        })
        .collect()
}

/// Render the source index and selected excerpts in the model's prompt format.
pub fn format_context(chunks: &[Chunk], sources: &[SourceRecord]) -> String {
    let index = sources
        .iter()
        .enumerate()
        .map(|(i, source)| {
            let pages = source
                .pages
                .filter(|pages| *pages != 0)
                .map(|pages| format!(", {pages} pages"))
                .unwrap_or_default();
            format!(
                "[S{}] {} ({}{pages})",
                i + 1,
                source.name,
                source.source_type.to_uppercase()
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let body = chunks
        .iter()
        .map(|chunk| {
            format!(
                "<<{} | {}>>\n{}",
                chunk.label, chunk.source_name, chunk.text
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    format!("SOURCE INDEX\n{index}\n\nSOURCE EXCERPTS\n{body}")
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderedContext {
    pub context: String,
    pub citations: Vec<Citation>,
}

pub fn render_context(chunks: &[Chunk], sources: &[SourceRecord]) -> RenderedContext {
    RenderedContext {
        context: format_context(chunks, sources),
        citations: chunks_to_citations(chunks),
    }
}

pub const CHAT_SYSTEM_PROMPT: &str = r#"You are Marginalia, a careful research assistant working inside a user's private notebook.
You answer using ONLY the provided source excerpts whenever the question concerns them.

Rules:
- Ground every factual claim in the excerpts and cite the excerpt label in square brackets, e.g. [S1-3]. Place citations right after the sentence they support. Cite multiple labels as [S1-3][S2-1].
- Only cite labels that actually appear in SOURCE EXCERPTS. Never invent labels.
- If the sources do not contain the answer, say so plainly, then (if useful) offer general knowledge clearly marked as "Outside the sources:".
- Prefer precise, structured answers: short paragraphs, lists, tables when comparing. Use Markdown.
- Quote short phrases verbatim when wording matters.
- If no sources are provided, act as a knowledgeable research assistant and say that no sources are attached."#;

/// Equivalent of `buildChatPrompt` over explicit, serializable domain values.
pub fn build_artifact_prompt(
    system_prefix: &str,
    context: &str,
    user_prompt: &str,
) -> Vec<ChatTurn> {
    vec![
        ChatTurn {
            role: "system".to_owned(),
            content: format!("{system_prefix}\n\n{context}"),
        },
        ChatTurn {
            role: "user".to_owned(),
            content: user_prompt.to_owned(),
        },
    ]
}

pub fn build_chat_prompt(input: ChatPromptInput<'_>) -> BuiltPrompt {
    let ChatPromptInput {
        question,
        history,
        sources,
        texts,
        budget,
        notebook_title,
        notebook_description,
        max_history,
    } = input;
    let chunks = build_chunks(sources, texts);
    let requested_history = max_history.unwrap_or(8);
    // Preserve JS `slice(-0) == slice(0)`: an explicit zero means all history.
    let start = if requested_history == 0 || history.len() <= requested_history {
        0
    } else {
        history.len() - requested_history
    };
    let recent: Vec<&Message> = history[start..]
        .iter()
        .filter(|message| {
            message.error.as_deref().is_none_or(str::is_empty)
                && !js_trim(&message.content).is_empty()
        })
        .collect();
    let mut query_parts = Vec::new();
    query_parts.push(question.to_owned());
    for message in recent.iter().rev().take(2).rev() {
        query_parts.push(message.content.clone());
    }
    let query = query_parts.join("\n");
    let selected = select_chunks(&chunks, &query, budget);
    let context = if sources.is_empty() {
        String::new()
    } else {
        format_context(&selected, sources)
    };
    let notebook_line = format!(
        "Notebook: \"{}\"{}. ",
        notebook_title,
        notebook_description
            .filter(|description| !description.is_empty())
            .map(|description| format!(" — {description}"))
            .unwrap_or_default()
    );
    let notebook_line = notebook_line.trim_end().to_owned();
    let source_context = if !context.is_empty() {
        let note = if selected.len() < chunks.len() {
            format!(
                "Note: {} of {} excerpts were selected for relevance; some material may be missing.\n\n",
                selected.len(),
                chunks.len()
            )
        } else {
            String::new()
        };
        format!("{note}{context}")
    } else {
        "No sources are attached to this notebook yet.".to_owned()
    };
    let system = [CHAT_SYSTEM_PROMPT, &notebook_line, &source_context].join("\n\n");

    let mut turns = vec![ChatTurn {
        role: "system".to_owned(),
        content: system,
    }];
    for message in &recent {
        turns.push(ChatTurn {
            role: message.role.clone(),
            content: message.content.clone(),
        });
    }
    turns.push(ChatTurn {
        role: "user".to_owned(),
        content: question.to_owned(),
    });

    BuiltPrompt {
        turns,
        citations: chunks_to_citations(&selected),
        chunks_sent: selected.len(),
        chunks_total: chunks.len(),
        chars_sent: selected.iter().map(|chunk| js_len(&chunk.text)).sum(),
    }
}

fn citation_token_end(text: &str, start: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    if bytes.get(start) != Some(&b'[') || bytes.get(start + 1) != Some(&b'S') {
        return None;
    }
    let mut i = start + 2;
    let first_digits = i;
    while bytes.get(i).is_some_and(u8::is_ascii_digit) {
        i += 1;
    }
    if i == first_digits {
        return None;
    }
    if bytes.get(i) == Some(&b'-') {
        i += 1;
        let second_digits = i;
        while bytes.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if i == second_digits {
            return None;
        }
    }
    (bytes.get(i) == Some(&b']')).then_some(i + 1)
}

/// Link citation labels to their in-app source chips, as the TS renderer does.
pub fn linkify_citations(markdown: &str) -> String {
    let mut output = String::with_capacity(markdown.len());
    let mut cursor = 0;
    while let Some(relative) = markdown[cursor..].find('[') {
        let start = cursor + relative;
        output.push_str(&markdown[cursor..start]);
        if let Some(end) = citation_token_end(markdown, start) {
            let token = &markdown[start..end];
            if !markdown[end..].starts_with('(') {
                let label = &markdown[start + 1..end - 1];
                output.push_str(&format!("[{label}](#cite:{label})"));
            } else {
                output.push_str(token);
            }
            cursor = end;
        } else {
            output.push('[');
            cursor = start + 1;
        }
    }
    output.push_str(&markdown[cursor..]);
    output
}

/// Remove citation tokens and collapse runs of two or more ASCII spaces.
pub fn strip_citations(markdown: &str) -> String {
    let mut without_cites = String::with_capacity(markdown.len());
    let mut cursor = 0;
    while cursor < markdown.len() {
        if let Some(end) = citation_token_end(markdown, cursor) {
            cursor = end;
            continue;
        }
        let ch = markdown[cursor..]
            .chars()
            .next()
            .expect("valid character boundary");
        without_cites.push(ch);
        cursor += ch.len_utf8();
    }

    let mut collapsed = String::with_capacity(without_cites.len());
    let mut chars = without_cites.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == ' ' {
            while chars.peek() == Some(&' ') {
                chars.next();
            }
        }
        collapsed.push(ch);
    }
    collapsed
}

#[cfg(target_arch = "wasm32")]
#[derive(Debug, PartialEq, Eq)]
struct PacketError;

#[cfg(target_arch = "wasm32")]
struct PacketReader<'a> {
    bytes: &'a [u8],
    cursor: usize,
}

#[cfg(target_arch = "wasm32")]
impl<'a> PacketReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, cursor: 0 }
    }

    fn read_u32(&mut self) -> Result<u32, PacketError> {
        let end = self.cursor.checked_add(4).ok_or(PacketError)?;
        let bytes = self.bytes.get(self.cursor..end).ok_or(PacketError)?;
        self.cursor = end;
        Ok(u32::from_le_bytes(
            bytes.try_into().map_err(|_| PacketError)?,
        ))
    }

    fn read_string(&mut self) -> Result<String, PacketError> {
        let length = usize::try_from(self.read_u32()?).map_err(|_| PacketError)?;
        let end = self.cursor.checked_add(length).ok_or(PacketError)?;
        let bytes = self.bytes.get(self.cursor..end).ok_or(PacketError)?;
        self.cursor = end;
        String::from_utf8(bytes.to_vec()).map_err(|_| PacketError)
    }

    fn is_empty(&self) -> bool {
        self.cursor == self.bytes.len()
    }
}

#[cfg(target_arch = "wasm32")]
fn write_u32(bytes: &mut Vec<u8>, value: usize) -> Result<(), PacketError> {
    let value = u32::try_from(value).map_err(|_| PacketError)?;
    bytes.extend_from_slice(&value.to_le_bytes());
    Ok(())
}

#[cfg(target_arch = "wasm32")]
fn write_string(bytes: &mut Vec<u8>, value: &str) -> Result<(), PacketError> {
    write_u32(bytes, value.len())?;
    bytes.extend_from_slice(value.as_bytes());
    Ok(())
}

#[cfg(target_arch = "wasm32")]
fn decode_select_packet(packet: &[u8]) -> Result<(String, usize, Vec<Chunk>), PacketError> {
    let mut reader = PacketReader::new(packet);
    let query = reader.read_string()?;
    let budget = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    let count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if count > 100_000 {
        return Err(PacketError);
    }
    let mut chunks = Vec::with_capacity(count);
    for _ in 0..count {
        let source_id = reader.read_string()?;
        let source_name = reader.read_string()?;
        let source_index = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
        let chunk_index = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
        let text = reader.read_string()?;
        let label = reader.read_string()?;
        chunks.push(Chunk {
            source_id,
            source_name,
            source_index,
            chunk_index,
            text,
            label,
        });
    }
    if !reader.is_empty() {
        return Err(PacketError);
    }
    Ok((query, budget, chunks))
}

#[cfg(target_arch = "wasm32")]
fn decode_build_packet(
    packet: &[u8],
) -> Result<(Vec<SourceRecord>, HashMap<String, String>), PacketError> {
    let mut reader = PacketReader::new(packet);
    let count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if count > 100_000 {
        return Err(PacketError);
    }
    let mut sources = Vec::with_capacity(count);
    let mut texts = HashMap::new();
    for _ in 0..count {
        let id = reader.read_string()?;
        let name = reader.read_string()?;
        let source_type = reader.read_string()?;
        let pages = match reader.read_u32()? {
            0 => None,
            1 => Some(reader.read_u32()?),
            _ => return Err(PacketError),
        };
        let has_text = reader.read_u32()?;
        let text = match has_text {
            0 => None,
            1 => Some(reader.read_string()?),
            _ => return Err(PacketError),
        };
        if let Some(text) = text {
            texts.insert(id.clone(), text);
        }
        sources.push(SourceRecord {
            id,
            name,
            source_type,
            pages,
        });
    }
    if !reader.is_empty() {
        return Err(PacketError);
    }
    Ok((sources, texts))
}

#[cfg(target_arch = "wasm32")]
fn decode_render_packet(packet: &[u8]) -> Result<(Vec<SourceRecord>, Vec<Chunk>), PacketError> {
    let mut reader = PacketReader::new(packet);
    let source_count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if source_count > 100_000 {
        return Err(PacketError);
    }
    let mut sources = Vec::with_capacity(source_count);
    for _ in 0..source_count {
        let id = reader.read_string()?;
        let name = reader.read_string()?;
        let source_type = reader.read_string()?;
        let pages = match reader.read_u32()? {
            0 => None,
            1 => Some(reader.read_u32()?),
            _ => return Err(PacketError),
        };
        sources.push(SourceRecord {
            id,
            name,
            source_type,
            pages,
        });
    }
    let chunk_count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if chunk_count > 100_000 {
        return Err(PacketError);
    }
    let mut chunks = Vec::with_capacity(chunk_count);
    for _ in 0..chunk_count {
        chunks.push(Chunk {
            source_id: reader.read_string()?,
            source_name: reader.read_string()?,
            source_index: usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?,
            chunk_index: usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?,
            text: reader.read_string()?,
            label: reader.read_string()?,
        });
    }
    if !reader.is_empty() {
        return Err(PacketError);
    }
    Ok((sources, chunks))
}

#[cfg(target_arch = "wasm32")]
struct PromptRequest {
    question: String,
    history: Vec<Message>,
    sources: Vec<SourceRecord>,
    texts: HashMap<String, String>,
    budget: usize,
    notebook_title: String,
    notebook_description: Option<String>,
    max_history: Option<usize>,
}

#[cfg(target_arch = "wasm32")]
fn decode_prompt_packet(packet: &[u8]) -> Result<PromptRequest, PacketError> {
    let mut reader = PacketReader::new(packet);
    let question = reader.read_string()?;
    let budget = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    let notebook_title = reader.read_string()?;
    let notebook_description = match reader.read_u32()? {
        0 => None,
        1 => Some(reader.read_string()?),
        _ => return Err(PacketError),
    };
    let max_history = match reader.read_u32()? {
        0 => None,
        1 => Some(usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?),
        _ => return Err(PacketError),
    };
    let source_count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if source_count > 100_000 {
        return Err(PacketError);
    }
    let mut sources = Vec::with_capacity(source_count);
    let mut texts = HashMap::new();
    for _ in 0..source_count {
        let id = reader.read_string()?;
        let name = reader.read_string()?;
        let source_type = reader.read_string()?;
        let pages = match reader.read_u32()? {
            0 => None,
            1 => Some(reader.read_u32()?),
            _ => return Err(PacketError),
        };
        let text = match reader.read_u32()? {
            0 => None,
            1 => Some(reader.read_string()?),
            _ => return Err(PacketError),
        };
        if let Some(text) = text {
            texts.insert(id.clone(), text);
        }
        sources.push(SourceRecord {
            id,
            name,
            source_type,
            pages,
        });
    }
    let history_count = usize::try_from(reader.read_u32()?).map_err(|_| PacketError)?;
    if history_count > 100_000 {
        return Err(PacketError);
    }
    let mut history = Vec::with_capacity(history_count);
    for _ in 0..history_count {
        let role = reader.read_string()?;
        let content = reader.read_string()?;
        let error = match reader.read_u32()? {
            0 => None,
            1 => Some(reader.read_string()?),
            _ => return Err(PacketError),
        };
        history.push(Message {
            role,
            content,
            error,
        });
    }
    if !reader.is_empty() {
        return Err(PacketError);
    }
    Ok(PromptRequest {
        question,
        history,
        sources,
        texts,
        budget,
        notebook_title,
        notebook_description,
        max_history,
    })
}

#[cfg(target_arch = "wasm32")]
fn encode_prompt_result(result: &BuiltPrompt) -> Result<Vec<u8>, PacketError> {
    let mut bytes = Vec::new();
    write_u32(&mut bytes, result.turns.len())?;
    for turn in &result.turns {
        write_string(&mut bytes, &turn.role)?;
        write_string(&mut bytes, &turn.content)?;
    }
    write_u32(&mut bytes, result.citations.len())?;
    for citation in &result.citations {
        write_string(&mut bytes, &citation.label)?;
        write_string(&mut bytes, &citation.source_id)?;
        write_string(&mut bytes, &citation.source_name)?;
        write_u32(&mut bytes, citation.chunk_index)?;
        write_string(&mut bytes, &citation.quote)?;
    }
    write_u32(&mut bytes, result.chunks_sent)?;
    write_u32(&mut bytes, result.chunks_total)?;
    write_u32(&mut bytes, result.chars_sent)?;
    Ok(bytes)
}

#[cfg(target_arch = "wasm32")]
fn encode_rendered_context(rendered: &RenderedContext) -> Result<Vec<u8>, PacketError> {
    let mut bytes = Vec::new();
    write_string(&mut bytes, &rendered.context)?;
    write_u32(&mut bytes, rendered.citations.len())?;
    for citation in &rendered.citations {
        write_string(&mut bytes, &citation.label)?;
        write_string(&mut bytes, &citation.source_id)?;
        write_string(&mut bytes, &citation.source_name)?;
        write_u32(&mut bytes, citation.chunk_index)?;
        write_string(&mut bytes, &citation.quote)?;
    }
    Ok(bytes)
}

#[cfg(target_arch = "wasm32")]
fn encode_chunks(chunks: &[Chunk]) -> Result<Vec<u8>, PacketError> {
    let mut bytes = Vec::new();
    write_u32(&mut bytes, chunks.len())?;
    for chunk in chunks {
        write_string(&mut bytes, &chunk.source_id)?;
        write_string(&mut bytes, &chunk.source_name)?;
        write_u32(&mut bytes, chunk.source_index)?;
        write_u32(&mut bytes, chunk.chunk_index)?;
        write_string(&mut bytes, &chunk.text)?;
        write_string(&mut bytes, &chunk.label)?;
    }
    Ok(bytes)
}

#[cfg(target_arch = "wasm32")]
mod wasm_api {
    use std::{ptr, slice};

    use super::{
        ChatPromptInput, PacketReader, build_artifact_prompt, build_chat_prompt, build_chunks,
        decode_build_packet, decode_prompt_packet, decode_render_packet, decode_select_packet,
        encode_chunks, encode_prompt_result, encode_rendered_context, linkify_citations,
        normalize_text, render_context, select_chunks, write_string, write_u32,
    };

    /// Allocate an exact-size buffer in the WebAssembly linear memory.
    #[unsafe(no_mangle)]
    pub extern "C" fn marginalia_alloc(length: u32) -> *mut u8 {
        let buffer = vec![0_u8; length as usize].into_boxed_slice();
        Box::into_raw(buffer) as *mut u8
    }

    /// Release a buffer previously returned by `marginalia_alloc`.
    ///
    /// # Safety
    /// `pointer` and `length` must be the exact pair previously returned by
    /// `marginalia_alloc`, and the buffer must not have been freed already.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_free(pointer: *mut u8, length: u32) {
        if !pointer.is_null() {
            let slice = ptr::slice_from_raw_parts_mut(pointer, length as usize);
            drop(unsafe { Box::from_raw(slice) });
        }
    }

    /// Transform citation tokens into application markdown links.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_linkify_citations(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let mut reader = PacketReader::new(packet);
        let Ok(input) = reader.read_string() else {
            return -1;
        };
        if !reader.is_empty() {
            return -1;
        }
        let result = linkify_citations(&input);
        let mut output = Vec::new();
        if write_string(&mut output, &result).is_err() {
            return -1;
        }
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Remove untrusted citation tokens before text-only output.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_strip_citations(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let mut reader = PacketReader::new(packet);
        let Ok(input) = reader.read_string() else {
            return -1;
        };
        if !reader.is_empty() {
            return -1;
        }
        let result = super::strip_citations(&input);
        let mut output = Vec::new();
        if write_string(&mut output, &result).is_err() {
            return -1;
        }
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Normalize extracted source text using the application's whitespace rules.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_normalize_text(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let mut reader = PacketReader::new(packet);
        let Ok(input) = reader.read_string() else {
            return -1;
        };
        if !reader.is_empty() {
            return -1;
        }
        let normalized = normalize_text(&input);
        let mut output = Vec::new();
        if write_string(&mut output, &normalized).is_err() {
            return -1;
        }
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Render a source index, selected context, and source citations.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_render_context(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let Ok((sources, chunks)) = decode_render_packet(packet) else {
            return -1;
        };
        let rendered = render_context(&chunks, &sources);
        let Ok(output) = encode_rendered_context(&rendered) else {
            return -1;
        };
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Assemble provider-ready turns for an artifact generation request.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_build_artifact_prompt(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let mut reader = PacketReader::new(packet);
        let (Ok(system_prefix), Ok(context), Ok(user_prompt)) = (
            reader.read_string(),
            reader.read_string(),
            reader.read_string(),
        ) else {
            return -1;
        };
        if !reader.is_empty() {
            return -1;
        }
        let turns = build_artifact_prompt(&system_prefix, &context, &user_prompt);
        let mut output = Vec::new();
        if write_u32(&mut output, turns.len()).is_err() {
            return -1;
        }
        for turn in turns {
            if write_string(&mut output, &turn.role).is_err()
                || write_string(&mut output, &turn.content).is_err()
            {
                return -1;
            }
        }
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Build the complete grounded chat prompt inside Rust/WASM.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_build_chat_prompt(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let Ok(input) = decode_prompt_packet(packet) else {
            return -1;
        };
        let result = build_chat_prompt(ChatPromptInput {
            question: &input.question,
            history: &input.history,
            sources: &input.sources,
            texts: &input.texts,
            budget: input.budget,
            notebook_title: &input.notebook_title,
            notebook_description: input.notebook_description.as_deref(),
            max_history: input.max_history,
        });
        let Ok(output) = encode_prompt_result(&result) else {
            return -1;
        };
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Chunk all submitted sources and return provenance-bearing excerpts.
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not overlap.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_build_chunks(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let Ok((sources, texts)) = decode_build_packet(packet) else {
            return -1;
        };
        let chunks = build_chunks(&sources, &texts);
        let Ok(output) = encode_chunks(&chunks) else {
            return -1;
        };
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }

    /// Run lexical chunk selection over a length-prefixed request packet.
    ///
    /// The result is the required byte count on success. Pass a null output
    /// pointer once to learn the required size; call again with a buffer of at
    /// least that size. A negative return indicates malformed input or an
    /// insufficient output buffer (`-required_size`).
    ///
    /// # Safety
    /// Non-null input and output pointers must reference valid allocations in
    /// this module's WebAssembly memory. Input and output allocations must not
    /// overlap during the call.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn marginalia_select_chunks(
        input_pointer: *const u8,
        input_length: u32,
        output_pointer: *mut u8,
        output_capacity: u32,
    ) -> i32 {
        if input_pointer.is_null() {
            return -1;
        }
        let packet = unsafe { slice::from_raw_parts(input_pointer, input_length as usize) };
        let Ok((query, budget, chunks)) = decode_select_packet(packet) else {
            return -1;
        };
        let selected = select_chunks(&chunks, &query, budget);
        let Ok(output) = encode_chunks(&selected) else {
            return -1;
        };
        let Ok(required) = i32::try_from(output.len()) else {
            return -1;
        };
        if output_pointer.is_null() || (output_capacity as usize) < output.len() {
            return -required;
        }
        unsafe {
            ptr::copy_nonoverlapping(output.as_ptr(), output_pointer, output.len());
        }
        required
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(source: &str, source_index: usize, index: usize, text: &str) -> Chunk {
        Chunk {
            source_id: format!("s{source_index}"),
            source_name: source.to_owned(),
            source_index,
            chunk_index: index,
            text: text.to_owned(),
            label: format!("S{source_index}-{index}"),
        }
    }

    fn source(id: &str, name: &str, source_type: &str, pages: Option<u32>) -> SourceRecord {
        SourceRecord {
            id: id.to_owned(),
            name: name.to_owned(),
            source_type: source_type.to_owned(),
            pages,
        }
    }

    #[test]
    fn assembles_artifact_turns_in_provider_order() {
        assert_eq!(
            build_artifact_prompt("Instructions", "SOURCE EXCERPTS", "Create a summary"),
            vec![
                ChatTurn {
                    role: "system".to_owned(),
                    content: "Instructions\n\nSOURCE EXCERPTS".to_owned(),
                },
                ChatTurn {
                    role: "user".to_owned(),
                    content: "Create a summary".to_owned(),
                },
            ]
        );
    }

    #[test]
    fn normalizes_document_text_and_ecmascript_whitespace() {
        assert_eq!(
            normalize_text("\u{feff}  Alpha\t\u{00a0} beta  \r\n\r\n\r\n  Gamma  "),
            "Alpha beta\n\nGamma"
        );
        assert_eq!(normalize_text("\n\n"), "");
    }

    #[test]
    fn tokenizes_unicode_and_removes_stop_words() {
        assert_eq!(
            tokenize("The photosynthesis — light café and cells!"),
            vec!["photosynthesis", "light", "café", "cells"]
        );
    }

    #[test]
    fn chunking_aligns_paragraphs_and_oversized_sentences() {
        assert_eq!(
            chunk_text("alpha\n\nbeta", 100),
            vec!["alpha\n\nbeta".to_owned()]
        );
        assert_eq!(
            chunk_text("Alpha. Next sentence. Last bit.", 15),
            vec![
                "Alpha.".to_owned(),
                "Next sentence.".to_owned(),
                "Last bit.".to_owned()
            ]
        );
    }

    #[test]
    fn javascript_utf16_length_is_used_for_budget() {
        let chunks = [chunk("A", 1, 1, "😀😀"), chunk("B", 2, 1, "water")];
        // Two emoji occupy four JS code units, so they do not fit a budget of 3.
        assert!(select_chunks(&chunks[..1], "water", 3).is_empty());
        assert_eq!(
            select_chunks(&chunks, "water", 5)
                .iter()
                .map(|c| c.label.as_str())
                .collect::<Vec<_>>(),
            vec!["S2-1"]
        );
    }

    #[test]
    fn prioritizes_query_matches_then_restores_document_order() {
        let chunks = [
            chunk("Bio", 1, 2, "Photosynthesis uses light energy."),
            chunk("Chem", 2, 1, "Light and photosynthesis work."),
            chunk("Bio", 1, 1, "An opening overview of plant life."),
        ];
        let chosen = select_chunks(&chunks, "photosynthesis light", 70);
        assert_eq!(
            chosen.iter().map(|c| c.label.as_str()).collect::<Vec<_>>(),
            vec!["S1-2", "S2-1"]
        );
    }

    #[test]
    fn fitting_budget_preserves_every_chunk_in_input_order() {
        let chunks = [chunk("B", 2, 1, "second"), chunk("A", 1, 1, "first")];
        assert_eq!(select_chunks(&chunks, "nothing", 100), chunks.to_vec());
    }

    #[test]
    fn builds_stable_chunk_labels_and_context_provenance() {
        let sources = [
            source("missing", "Missing", "pdf", None),
            source("bio", "Biology", "txt", Some(2)),
        ];
        let texts = HashMap::from([(
            "bio".to_owned(),
            "Photosynthesis uses light energy.".to_owned(),
        )]);
        let chunks = build_chunks(&sources, &texts);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].label, "S2-1");
        assert_eq!(
            format_context(&chunks, &sources),
            "SOURCE INDEX\n[S1] Missing (PDF)\n[S2] Biology (TXT, 2 pages)\n\nSOURCE EXCERPTS\n<<S2-1 | Biology>>\nPhotosynthesis uses light energy."
        );
    }

    #[test]
    fn assembles_chat_prompt_with_real_citations_and_history() {
        let sources = [source("bio", "Biology", "txt", Some(2))];
        let texts = HashMap::from([(
            "bio".to_owned(),
            "Photosynthesis uses light energy.".to_owned(),
        )]);
        let history = [
            Message {
                role: "user".to_owned(),
                content: "What does the source say?".to_owned(),
                error: None,
            },
            Message {
                role: "assistant".to_owned(),
                content: "A discarded response".to_owned(),
                error: Some("failed".to_owned()),
            },
        ];
        let built = build_chat_prompt(ChatPromptInput {
            question: "Explain photosynthesis",
            history: &history,
            sources: &sources,
            texts: &texts,
            budget: 1_000,
            notebook_title: "Plant notebook",
            notebook_description: Some("botany"),
            max_history: None,
        });
        assert_eq!(built.turns.len(), 3);
        assert_eq!(built.turns[0].role, "system");
        assert!(
            built.turns[0]
                .content
                .contains("Notebook: \"Plant notebook\" — botany.")
        );
        assert!(
            built.turns[0]
                .content
                .contains("[S1] Biology (TXT, 2 pages)")
        );
        assert_eq!(built.turns[1].content, "What does the source say?");
        assert_eq!(built.turns[2].content, "Explain photosynthesis");
        assert_eq!(built.chunks_sent, 1);
        assert_eq!(built.chunks_total, 1);
        assert_eq!(built.citations[0].label, "S1-1");
        assert_eq!(
            built.citations[0].quote,
            "Photosynthesis uses light energy."
        );
    }

    #[test]
    fn citation_markdown_transformations_match_source_conventions() {
        assert_eq!(
            linkify_citations("Fact [S1-2] and [S3](https://example.test) [S2] [Sx]"),
            "Fact [S1-2](#cite:S1-2) and [S3](https://example.test) [S2](#cite:S2) [Sx]"
        );
        assert_eq!(
            strip_citations("Fact [S1-2]  and [S2] [S3](#link)"),
            "Fact and (#link)"
        );
    }
}
