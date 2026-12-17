use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub text: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub text: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct NotebookRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub sources: Vec<Source>,
    #[serde(default)]
    pub notes: Vec<Note>,
}

#[derive(Debug, Serialize)]
struct NotebookFile {
    version: u32,
    active_notebook_id: String,
    notebooks: Vec<NotebookRecord>,
}

#[derive(Debug, Deserialize)]
struct StoredFile {
    version: u32,
    #[serde(default)]
    sources: Vec<Source>,
    #[serde(default)]
    notebooks: Vec<NotebookRecord>,
    #[serde(default)]
    active_notebook_id: Option<String>,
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
            let stored: StoredFile = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Notebook file is invalid JSON: {error}"))?;
            match stored.version {
                1 => {
                    let record = NotebookRecord {
                        id: unique_id()?,
                        name: "Research notebook".into(),
                        sources: stored.sources,
                        notes: Vec::new(),
                    };
                    NotebookFile {
                        version: 2,
                        active_notebook_id: record.id.clone(),
                        notebooks: vec![record],
                    }
                }
                2 if !stored.notebooks.is_empty() => {
                    let active_notebook_id = stored
                        .active_notebook_id
                        .filter(|id| stored.notebooks.iter().any(|book| &book.id == id))
                        .unwrap_or_else(|| stored.notebooks[0].id.clone());
                    NotebookFile {
                        version: 2,
                        active_notebook_id,
                        notebooks: stored.notebooks,
                    }
                }
                version => {
                    return Err(format!(
                        "Unsupported or empty notebook format version {version}."
                    ));
                }
            }
        } else {
            let record = NotebookRecord {
                id: unique_id()?,
                name: "Research notebook".into(),
                sources: Vec::new(),
                notes: Vec::new(),
            };
            NotebookFile {
                version: 2,
                active_notebook_id: record.id.clone(),
                notebooks: vec![record],
            }
        };
        Ok(Self { path, data })
    }

    pub fn notebook_count(&self) -> usize {
        self.data.notebooks.len()
    }

    pub fn active_notebook(&self) -> &NotebookRecord {
        self.data
            .notebooks
            .iter()
            .find(|book| book.id == self.data.active_notebook_id)
            .unwrap_or(&self.data.notebooks[0])
    }

    pub fn notebook_names(&self) -> String {
        self.data
            .notebooks
            .iter()
            .enumerate()
            .map(|(i, book)| format!("{}. {}", i + 1, book.name))
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn sources(&self) -> &[Source] {
        &self.active_notebook().sources
    }

    pub fn notes(&self) -> &[Note] {
        &self.active_notebook().notes
    }

    pub fn create_notebook(&mut self, name: &str) -> Result<(), String> {
        let name = marginalia_core::normalize_text(name);
        if name.is_empty() {
            return Err("Give the new notebook a name first.".into());
        }
        let id = unique_id()?;
        self.data.notebooks.push(NotebookRecord {
            id: id.clone(),
            name,
            sources: Vec::new(),
            notes: Vec::new(),
        });
        self.data.active_notebook_id = id;
        self.save()
    }

    pub fn next_notebook(&mut self) -> Result<(), String> {
        if self.data.notebooks.len() < 2 {
            return Err("Create another notebook before switching.".into());
        }
        let index = self
            .data
            .notebooks
            .iter()
            .position(|book| book.id == self.data.active_notebook_id)
            .unwrap_or(0);
        self.data.active_notebook_id = self.data.notebooks[(index + 1) % self.data.notebooks.len()]
            .id
            .clone();
        self.save()
    }

    pub fn delete_active_notebook(&mut self) -> Result<(), String> {
        if self.data.notebooks.len() < 2 {
            return Err("The last notebook cannot be deleted.".into());
        }
        let index = self
            .data
            .notebooks
            .iter()
            .position(|book| book.id == self.data.active_notebook_id)
            .unwrap_or(0);
        self.data.notebooks.remove(index);
        self.data.active_notebook_id = self.data.notebooks
            [index.min(self.data.notebooks.len() - 1)]
        .id
        .clone();
        self.save()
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
        let source = Source {
            id: unique_id()?,
            name,
            text,
        };
        self.active_notebook_mut().sources.push(source);
        self.save()
    }

    pub fn remove_source(&mut self, id: &str) -> Result<(), String> {
        let sources = &mut self.active_notebook_mut().sources;
        let Some(index) = sources.iter().position(|source| source.id == id) else {
            return Err("That source is no longer in this notebook.".into());
        };
        sources.remove(index);
        self.save()
    }

    pub fn add_note(&mut self, title: &str, text: &str) -> Result<(), String> {
        let title = marginalia_core::normalize_text(title);
        let text = marginalia_core::normalize_text(text);
        if title.is_empty() || text.is_empty() {
            return Err("A note needs both a title and some text.".into());
        }
        self.active_notebook_mut().notes.push(Note {
            id: unique_id()?,
            title,
            text,
        });
        self.save()
    }

    pub fn clear_sources(&mut self) -> Result<(), String> {
        self.active_notebook_mut().sources.clear();
        self.save()
    }

    pub fn answer_from_sources(&self, question: &str) -> Result<String, String> {
        let question = marginalia_core::normalize_text(question);
        if question.is_empty() {
            return Err("Type a question first.".into());
        }
        if self.sources().is_empty() {
            return Err("Add a source before asking a question.".into());
        }

        let mut chunks = Vec::new();
        for (source_index, source) in self.sources().iter().enumerate() {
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

    fn active_notebook_mut(&mut self) -> &mut NotebookRecord {
        let index = self
            .data
            .notebooks
            .iter()
            .position(|book| book.id == self.data.active_notebook_id)
            .unwrap_or(0);
        &mut self.data.notebooks[index]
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

fn unique_id() -> Result<String, String> {
    static NEXT_ID: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "System clock is before the Unix epoch.".to_owned())?;
    let sequence = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    Ok(format!(
        "{}-{}-{}-{sequence}",
        std::process::id(),
        now.as_secs(),
        now.subsec_nanos()
    ))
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
    fn notebooks_are_independent_and_survive_reopen() {
        let path = temp_file();
        let mut library = Notebook::open_at(&path).unwrap();
        library
            .add_source("Old notes", "Kestrels hunt over grassland.")
            .unwrap();
        library.create_notebook("Biology").unwrap();
        library
            .add_source("New notes", "Owls hunt at night.")
            .unwrap();
        assert_eq!(library.notebook_count(), 2);
        assert_eq!(library.sources()[0].name, "New notes");
        library.next_notebook().unwrap();
        assert_eq!(library.sources()[0].name, "Old notes");
        drop(library);
        let reopened = Notebook::open_at(&path).unwrap();
        assert_eq!(reopened.notebook_count(), 2);
        assert_eq!(reopened.active_notebook().name, "Research notebook");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn migrates_the_previous_single_notebook_format() {
        let path = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            &path,
            r#"{"version":1,"sources":[{"id":"old-1","name":"Imported","text":"The old source remains."}]}"#,
        )
        .unwrap();
        let mut library = Notebook::open_at(&path).unwrap();
        assert_eq!(library.active_notebook().name, "Research notebook");
        assert_eq!(library.sources()[0].name, "Imported");
        library
            .add_note("Migration", "Saved as version two.")
            .unwrap();
        drop(library);
        assert_eq!(Notebook::open_at(&path).unwrap().notebook_count(), 1);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn saves_notes_and_prevents_deleting_the_last_notebook() {
        let path = temp_file();
        let mut library = Notebook::open_at(&path).unwrap();
        library.add_note("Plan", "Review chapter two.").unwrap();
        assert_eq!(library.notes()[0].title, "Plan");
        assert!(library.delete_active_notebook().is_err());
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
