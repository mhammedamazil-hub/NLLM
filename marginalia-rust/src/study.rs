use serde::{Deserialize, Serialize};
use serde_json::{json, Value as V};
use std::{
    collections::{HashMap, HashSet},
    io::Read,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn id() -> String {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    format!("native-{}-{}", now(), N.fetch_add(1, Ordering::Relaxed))
}
pub fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub app: String,
    pub version: u32,
    pub exported_at: u64,
    pub notebooks: Vec<V>,
    pub sources: Vec<V>,
    pub source_texts: Vec<V>,
    #[serde(default)]
    pub notes: Vec<V>,
    #[serde(default)]
    pub messages: Vec<V>,
    #[serde(default)]
    pub artifacts: Vec<V>,
    #[serde(default)]
    pub spaces: Vec<V>,
}
impl Workspace {
    pub fn sample() -> Self {
        let mut w = Self {
            app: "marginalia".into(),
            version: 1,
            exported_at: now(),
            ..Default::default()
        };
        let b = w.book("Sample · How glass bends light");
        w.notebooks[0]["sample"] = json!(true);
        for (name, text) in crate::sample::SOURCES {
            w.add(&b, name, text, true);
        }
        w.add(&b,"Why this sample exists","Explore these sample sources, try a local search for Fresnel, or configure a provider and make a quiz in Studio.",false);
        w
    }
    pub fn book(&mut self, name: &str) -> String {
        let key = id();
        self.notebooks.push(json!({"id":key,"title":name,"description":"","hue":38,"createdAt":now(),"updatedAt":now()}));
        key
    }
    pub fn add(&mut self, b: &str, name: &str, text: &str, source: bool) {
        let key = id();
        if source {
            self.sources.push(json!({"id":key,"notebookId":b,"name":name,"enabled":true,"status":"ready","type":"text","meta":{},"charCount":text.chars().count(),"createdAt":now()}));
            self.source_texts.push(json!({"sourceId":key,"text":text}));
        } else {
            self.notes.push(json!({"id":key,"notebookId":b,"title":name,"content":text,"sourceIds":[],"createdAt":now(),"updatedAt":now()}));
        }
    }
    pub fn remove(&mut self, b: &str) {
        self.notebooks.retain(|v| v["id"] != b);
        for list in [
            &mut self.sources,
            &mut self.notes,
            &mut self.messages,
            &mut self.artifacts,
            &mut self.spaces,
        ] {
            list.retain(|v| v["notebookId"] != b);
        }
        self.clean()
    }
    pub fn clean(&mut self) {
        self.source_texts
            .retain(|t| self.sources.iter().any(|v| v["id"] == t["sourceId"]));
    }
    pub fn parse(text: &str) -> Result<Self, String> {
        let w: Self = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if w.app != "marginalia"
            || w.version != 1
            || [
                &w.notebooks,
                &w.sources,
                &w.notes,
                &w.messages,
                &w.artifacts,
                &w.spaces,
            ]
            .iter()
            .any(|a| a.iter().any(|r| s(&r["id"]).is_empty()))
            || w.source_texts.iter().any(|r| !r.is_object())
        {
            return Err("Expected a Marginalia v1 workspace".into());
        }
        Ok(w)
    }
    pub fn merge(&mut self, other: Self) {
        for (list, incoming, key) in [
            (&mut self.notebooks, other.notebooks, "id"),
            (&mut self.sources, other.sources, "id"),
            (&mut self.source_texts, other.source_texts, "sourceId"),
            (&mut self.notes, other.notes, "id"),
            (&mut self.messages, other.messages, "id"),
            (&mut self.artifacts, other.artifacts, "id"),
            (&mut self.spaces, other.spaces, "id"),
        ] {
            for item in incoming {
                list.retain(|r| r[key] != item[key]);
                list.push(item)
            }
        }
    }
    pub fn retrieve(&self, b: &str, query: &str, budget: usize) -> (String, Vec<V>) {
        let mut rows = vec![];
        let mut freq = HashMap::new();
        let q: HashSet<_> = tokens(query).into_iter().collect();
        for (i, src) in self
            .sources
            .iter()
            .filter(|r| r["notebookId"] == b && r["enabled"] == true)
            .enumerate()
        {
            if let Some(t) = self
                .source_texts
                .iter()
                .find(|r| r["sourceId"] == src["id"])
            {
                for (j, text) in chunk(s(&t["text"]), 1400).into_iter().enumerate() {
                    let terms = tokens(&text);
                    for word in terms.iter().collect::<HashSet<_>>() {
                        *freq.entry(word.clone()).or_insert(0usize) += 1;
                    }
                    let cite = json!({"label":format!("S{}-{}",i+1,j+1),"sourceId":src["id"],"sourceName":src["name"],"chunkIndex":j+1,"quote":text.chars().take(240).collect::<String>()});
                    rows.push((text, cite, terms));
                }
            }
        }
        let n = rows.len() as f64;
        let mut ranked: Vec<_> = rows
            .iter()
            .enumerate()
            .map(|(i, (_, c, terms))| {
                let mut score = if c["chunkIndex"] == 1 { 0.05 } else { 0. };
                for term in terms.iter().filter(|t| q.contains(*t)) {
                    score += (1. + n / freq[term] as f64).ln() / ((terms.len() + 1) as f64).sqrt();
                }
                (i, score)
            })
            .collect();
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut room = budget;
        ranked.retain(|(i, _)| {
            let size = rows[*i].0.chars().count();
            if size > room {
                return false;
            }
            room -= size;
            true
        });
        ranked.sort_by_key(|x| x.0);
        let mut prompt = String::new();
        let mut cites = vec![];
        for (i, _) in ranked {
            let (text, c, _) = &rows[i];
            prompt.push_str(&format!(
                "[{}] {}\n{}\n\n",
                s(&c["label"]),
                s(&c["sourceName"]),
                text
            ));
            cites.push(c.clone());
        }
        (prompt, cites)
    }
}
fn tokens(t: &str) -> Vec<String> {
    let stop="a an the and or but if of to in on at by for with from as is are was were be been being this that these those it its into about over under than then so such not no do does did have has had will would can could should may might you your we our they their he she his her them what which who whom when where why how all any each more most other some very just also";
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() > 2 && !stop.split_whitespace().any(|x| x == *w))
        .map(String::from)
        .collect()
}
fn chunk(text: &str, size: usize) -> Vec<String> {
    let mut out = vec![];
    let mut current = String::new();
    fn flush(out: &mut Vec<String>, cur: &mut String) {
        if !cur.is_empty() {
            out.push(std::mem::take(cur))
        }
    }
    for p in text.split("\n\n").map(str::trim).filter(|x| !x.is_empty()) {
        if p.encode_utf16().count() > size {
            flush(&mut out, &mut current);
            let mut rest = p;
            while !rest.is_empty() {
                let end = rest
                    .char_indices()
                    .find(|(i, c)| c.is_whitespace() && rest[..*i].ends_with(['.', '!', '?']))
                    .map(|x| x.0)
                    .unwrap_or(rest.len());
                let part = &rest[..end];
                if current.encode_utf16().count() + 1 + part.encode_utf16().count() > size {
                    flush(&mut out, &mut current)
                }
                if !current.is_empty() {
                    current.push(' ')
                }
                current.push_str(part);
                rest = rest[end..].trim_start();
            }
            flush(&mut out, &mut current);
        } else {
            if current.encode_utf16().count() + 2 + p.encode_utf16().count() > size {
                flush(&mut out, &mut current)
            }
            if !current.is_empty() {
                current.push_str("\n\n")
            }
            current.push_str(p)
        }
    }
    flush(&mut out, &mut current);
    out
}
pub const PROVIDERS: [(&str, &str, &str); 4] = [
    (
        "Gemini",
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "gemini-2.5-flash",
    ),
    ("OpenAI", "https://api.openai.com/v1", "gpt-4o-mini"),
    (
        "Groq",
        "https://api.groq.com/openai/v1",
        "llama-3.3-70b-versatile",
    ),
    (
        "OpenRouter",
        "https://openrouter.ai/api/v1",
        "openai/gpt-4o-mini",
    ),
];
pub const TOOLS: [(&str, &str, &str); 12] = [
    ("Summary", "summary", ""),
    ("Study guide", "study_guide", ""),
    ("FAQ", "faq", ""),
    ("Briefing", "briefing", ""),
    ("Outline", "outline", ""),
    (
        "Flashcards",
        "flashcards",
        r#"{"kind":"flashcards","cards":[{"front":"","back":""}]}"#,
    ),
    (
        "Quiz",
        "quiz",
        r#"{"kind":"quiz","questions":[{"question":"","options":["a","b","c","d"],"answer":0,"explanation":""}]} (answer is the zero-based correct index)"#,
    ),
    (
        "Mind map",
        "mindmap",
        r#"{"kind":"mindmap","root":{"label":"","children":[{"label":"","children":[]}]}}"#,
    ),
    (
        "Audio overview script",
        "audio_overview",
        r#"{"kind":"audio","segments":[{"speaker":"A","text":""},{"speaker":"B","text":""}]}"#,
    ),
    (
        "Debate script",
        "audio_debate",
        r#"{"kind":"audio","segments":[{"speaker":"A","text":""},{"speaker":"B","text":""}]}"#,
    ),
    (
        "Slides",
        "slides",
        r#"{"kind":"slides","slides":[{"kind":"content","title":"","bullets":[""],"notes":"","cites":[]}]}"#,
    ),
    (
        "Lesson",
        "lesson",
        r#"{"kind":"lesson","title":"","steps":[{"board":[""],"say":""}]}"#,
    ),
];
pub fn structured(answer: &str, kind: &str) -> Result<V, String> {
    let bad = "Invalid or incomplete study material. Try again.";
    let a = answer
        .trim()
        .trim_start_matches("```json")
        .trim_matches('`')
        .trim();
    let v: V = serde_json::from_str(a).map_err(|_| bad)?;
    let (expected, key) = match kind {
        "flashcards" => (kind, "cards"),
        "quiz" => (kind, "questions"),
        "slides" => (kind, "slides"),
        "lesson" => (kind, "steps"),
        "mindmap" if v["kind"] == kind && v["root"]["label"].is_string() => return Ok(v),
        "audio_overview" | "audio_debate" => ("audio", "segments"),
        _ => return Err(bad.into()),
    };
    let arr = v[key].as_array().ok_or(bad)?;
    if v["kind"] != expected
        || arr.is_empty()
        || !arr.iter().all(|item| match expected {
            "quiz" => {
                item["question"].is_string()
                    && item["options"].as_array().is_some_and(|o| {
                        o.len() > 1
                            && o.iter().all(V::is_string)
                            && item["answer"].as_u64().is_some_and(|i| i < o.len() as u64)
                    })
            }
            "flashcards" => item["front"].is_string() && item["back"].is_string(),
            "slides" => item["title"].is_string(),
            "lesson" => item["board"].is_array(),
            _ => item["text"].is_string(),
        })
    {
        return Err(bad.into());
    }
    Ok(v)
}
pub fn ask(provider: usize, model: String, key: String, prompt: String) -> Result<String, String> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(100))
        .build();
    let r = agent
        .post(&format!("{}/chat/completions", PROVIDERS[provider].1))
        .set("Authorization", &format!("Bearer {}", key.trim()))
        .send_json(json!({"model":model.trim(),"messages":[{"role":"user","content":prompt}]}))
        .map_err(|e| e.to_string())?;
    let v: V = r.into_json().map_err(|e| e.to_string())?;
    let answer = s(&v["choices"][0]["message"]["content"]);
    if answer.trim().is_empty() || v["choices"][0]["finish_reason"] == "length" {
        return Err("Missing or truncated response".into());
    }
    Ok(answer.into())
}
pub fn read(path: &str) -> Result<String, String> {
    let net = path.starts_with("https://");
    let bytes = if net {
        let mut b = vec![];
        ureq::get(path)
            .timeout(Duration::from_secs(25))
            .call()
            .map_err(|e| e.to_string())?
            .into_reader()
            .take(16_000_001)
            .read_to_end(&mut b)
            .map_err(|e| e.to_string())?;
        b
    } else {
        std::fs::read(path).map_err(|e| e.to_string())?
    };
    if bytes.len() > 16_000_000 {
        return Err("16 MB limit".into());
    }
    let text = if bytes.starts_with(b"%PDF") {
        pdf_extract::extract_text_from_mem(&bytes).map_err(|e| e.to_string())?
    } else if net {
        html2text::from_read(bytes.as_slice(), 110).map_err(|e| e.to_string())?
    } else {
        String::from_utf8(bytes).map_err(|e| e.to_string())?
    };
    if text.trim().is_empty() {
        return Err("No readable text".into());
    }
    Ok(text)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge() {
        let mut w = Workspace::sample();
        let t = serde_json::to_string(&w).unwrap();
        w.merge(Workspace::parse(&t).unwrap());
        assert_eq!(w.sources.len(), 2);
        assert_eq!(w.source_texts.len(), 2);
        assert_eq!(w.notebooks.len(), 1);
    }
    #[test]
    fn selection() {
        let mut w = Workspace::default();
        w.add("b", "a", "water", true);
        w.add("b", "b", "glass", true);
        assert_eq!(w.retrieve("b", "glass", 5).1[0]["label"], "S2-1");
        w.sources[1]["enabled"] = json!(false);
        assert!(!w.retrieve("b", "glass", 500).0.contains("glass"));
    }
    #[test]
    fn reject() {
        assert!(structured(
            r#"{"kind":"quiz","questions":[{"question":"A","options":["X","Y"],"answer":2}]}"#,
            "quiz"
        )
        .is_err());
    }
    #[test]
    fn paragraphs() {
        assert_eq!(
            chunk("First. Second!\n\n Third", 8),
            vec!["First.", "Second!", "Third"]
        );
    }
}
