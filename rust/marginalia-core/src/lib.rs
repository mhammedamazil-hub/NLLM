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
}
