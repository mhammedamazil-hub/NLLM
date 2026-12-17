use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub text: String,
}

#[derive(Debug, Default, Deserialize, Serialize)]
struct NotebookFile {
    version: u32,
    sources: Vec<Source>,
}

#[derive(Debug)]
pub struct Notebook {
    path: PathBuf,
    data: NotebookFile,
}

impl Notebook {
    pub fn open_default() -> Result<Self, String> {
        Self::open_at(default_path()?)
    }

    pub fn open_at(path: impl Into<PathBuf>) -> Result<Self, String> {
        let path = path.into();
        let data = if path.exists() {
            let bytes =
                fs::read(&path).map_err(|error| format!("Could not read notebook: {error}"))?;
            serde_json::from_slice(&bytes)
                .map_err(|error| format!("Notebook file is invalid JSON: {error}"))?
        } else {
            NotebookFile {
                version: 1,
                sources: Vec::new(),
            }
        };
        if data.version != 1 {
            return Err(format!(
                "Unsupported notebook format version {}.",
                data.version
            ));
        }
        Ok(Self { path, data })
    }

    pub fn sources(&self) -> &[Source] {
        &self.data.sources
    }

    pub fn add_source(&mut self, name: &str, text: &str) -> Result<(), String> {
        let name = marginalia_core::normalize_text(name);
        let text = marginalia_core::normalize_text(text);
        if name.is_empty() {
            return Err("Give this source a name first.".into());
        }
        if text.is_empty() {
            return Err("Paste some source text before saving.".into());
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "System clock is before the Unix epoch.".to_owned())?;
        let id = format!("{}-{}", now.as_secs(), now.subsec_nanos());
        self.data.sources.push(Source { id, name, text });
        self.save()
    }

    pub fn clear(&mut self) -> Result<(), String> {
        self.data.sources.clear();
        self.save()
    }

    pub fn answer_from_sources(&self, question: &str) -> Result<String, String> {
        let question = marginalia_core::normalize_text(question);
        if question.is_empty() {
            return Err("Type a question first.".into());
        }
        if self.data.sources.is_empty() {
            return Err("Add a source before asking a question.".into());
        }

        let mut chunks = Vec::new();
        for (source_index, source) in self.data.sources.iter().enumerate() {
            for (chunk_index, text) in marginalia_core::chunk_text(&source.text, 1_200)
                .into_iter()
                .enumerate()
            {
                chunks.push(marginalia_core::Chunk {
                    source_id: source.id.clone(),
                    source_name: source.name.clone(),
                    source_index: source_index + 1,
                    chunk_index: chunk_index + 1,
                    label: format!("S{} · C{}", source_index + 1, chunk_index + 1),
                    text,
                });
            }
        }
        let query_terms = marginalia_core::tokenize(&question);
        if query_terms.is_empty() {
            return Err("Use at least one specific word in your question.".into());
        }
        let matched_chunks: Vec<_> = chunks
            .into_iter()
            .filter(|chunk| {
                let terms = marginalia_core::tokenize(&chunk.text);
                query_terms
                    .iter()
                    .any(|query_term| terms.contains(query_term))
            })
            .collect();
        let selected = marginalia_core::select_chunks(&matched_chunks, &question, 2_400);
        if selected.is_empty() {
            return Ok("I couldn't find a relevant passage in your saved sources. Try different keywords or add more material.".into());
        }

        let mut response = String::from(
            "Relevant passages from your notebook (local search; no AI response was generated):\n\n",
        );
        for chunk in selected.iter().take(3) {
            response.push_str(&format!(
                "[{} — {}]\n{}\n\n",
                chunk.label,
                chunk.source_name,
                excerpt(&chunk.text, 700)
            ));
        }
        Ok(response.trim_end().to_owned())
    }

    fn save(&self) -> Result<(), String> {
        let parent = self
            .path
            .parent()
            .ok_or_else(|| "Notebook path has no parent directory.".to_owned())?;
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create notebook folder: {error}"))?;
        let encoded = serde_json::to_vec_pretty(&self.data)
            .map_err(|error| format!("Could not encode notebook: {error}"))?;
        let temp = self.path.with_extension("json.tmp");
        let mut file = fs::File::create(&temp)
            .map_err(|error| format!("Could not write notebook: {error}"))?;
        file.write_all(&encoded)
            .map_err(|error| format!("Could not finish saving notebook: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Could not flush notebook to disk: {error}"))?;
        #[cfg(target_os = "windows")]
        if self.path.exists() {
            fs::remove_file(&self.path)
                .map_err(|error| format!("Could not replace notebook file: {error}"))?;
        }
        fs::rename(&temp, &self.path)
            .map_err(|error| format!("Could not replace notebook file: {error}"))?;
        Ok(())
    }
}

fn default_path() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("MARGINALIA_DATA_DIR") {
        return Ok(PathBuf::from(path).join("notebook.json"));
    }
    #[cfg(target_os = "windows")]
    if let Some(path) = std::env::var_os("APPDATA") {
        return Ok(PathBuf::from(path).join("Marginalia").join("notebook.json"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        #[cfg(target_os = "macos")]
        return Ok(PathBuf::from(home).join("Library/Application Support/Marginalia/notebook.json"));
        #[cfg(not(target_os = "macos"))]
        return Ok(PathBuf::from(home).join(".local/share/marginalia/notebook.json"));
    }
    Err("Could not find an app data folder. Set MARGINALIA_DATA_DIR and restart.".into())
}

fn excerpt(text: &str, max_chars: usize) -> String {
    let mut chars = text.chars();
    let excerpt: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{excerpt}…")
    } else {
        excerpt
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_file() -> PathBuf {
        let id = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("marginalia-native-test-{id}/notebook.json"))
    }

    #[test]
    fn sources_persist_and_search_returns_cited_passages() {
        let path = temp_file();
        let mut notebook = Notebook::open_at(&path).unwrap();
        notebook
            .add_source(
                "Field notes",
                "The kestrel hunts over open grassland. It can hover while watching for prey.",
            )
            .unwrap();
        let result = notebook
            .answer_from_sources("Where does the kestrel hunt?")
            .unwrap();
        assert!(result.contains("[S1 · C1 — Field notes]"));
        assert!(result.contains("open grassland"));
        drop(notebook);
        let reopened = Notebook::open_at(&path).unwrap();
        assert_eq!(reopened.sources().len(), 1);
        assert_eq!(reopened.sources()[0].name, "Field notes");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn unrelated_question_does_not_claim_a_source_match() {
        let path = temp_file();
        let mut notebook = Notebook::open_at(&path).unwrap();
        notebook
            .add_source("Field notes", "Kestrels hunt over open grassland.")
            .unwrap();
        let result = notebook
            .answer_from_sources("How do volcanoes erupt?")
            .unwrap();
        assert!(result.contains("couldn't find a relevant passage"));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn rejects_empty_sources_and_empty_questions() {
        let path = temp_file();
        let mut notebook = Notebook::open_at(&path).unwrap();
        assert!(notebook.add_source("", "text").is_err());
        assert!(notebook.add_source("Title", "  ").is_err());
        assert!(notebook.answer_from_sources(" ").is_err());
        assert!(notebook.sources().is_empty());
    }
}
