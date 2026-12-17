use std::process::Command;

use marginalia_core::{
    Chunk, chunk_text, linkify_citations, normalize_text, select_chunks, strip_citations, tokenize,
};

fn reference_output() -> String {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(std::path::Path::parent)
        .expect("crate lives under the repository's rust/ directory");
    let script = r#"
import { chunkText, linkifyCitations, selectChunks, stripCitations, tokenize } from "./src/lib/ai/context.ts";
import { normalizeText } from "./src/lib/utils.ts";
const raw = "\uFEFF  Alpha\t\u00a0 beta  \r\n\r\n\r\n  Gamma  ";
const chunks = [
  { sourceId: "s1", sourceName: "Bio", sourceIndex: 1, chunkIndex: 2, text: "Photosynthesis uses light energy.", label: "S1-2" },
  { sourceId: "s2", sourceName: "Chem", sourceIndex: 2, chunkIndex: 1, text: "Light and photosynthesis work.", label: "S2-1" },
  { sourceId: "s1", sourceName: "Bio", sourceIndex: 1, chunkIndex: 1, text: "An opening overview of plant life.", label: "S1-1" },
];
console.log([
  normalizeText(raw),
  tokenize("The Photosynthesis — light café and cells!").join("|"),
  chunkText("Alpha. Next sentence. Last bit.", 15).join("|"),
  selectChunks(chunks, "photosynthesis light", 70).map((chunk) => chunk.label).join("|"),
  linkifyCitations("Fact [S1-2] and [S3](https://example.test) [S2] [Sx]"),
  stripCitations("Fact [S1-2]  and [S2] [S3](#link)"),
].join("\n"));
"#;
    let result = Command::new("node")
        .args([
            "--disable-warning=ExperimentalWarning",
            "--experimental-strip-types",
            "--input-type=module",
            "-e",
            script,
        ])
        .current_dir(root)
        .output()
        .expect("Node.js is required to compare with the TypeScript implementation");
    assert!(
        result.status.success(),
        "TypeScript reference failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout)
        .expect("reference output is UTF-8")
        .trim_end()
        .to_owned()
}

#[test]
fn rust_grounding_core_matches_the_typescript_reference_vectors() {
    let chunks = [
        Chunk {
            source_id: "s1".to_owned(),
            source_name: "Bio".to_owned(),
            source_index: 1,
            chunk_index: 2,
            text: "Photosynthesis uses light energy.".to_owned(),
            label: "S1-2".to_owned(),
        },
        Chunk {
            source_id: "s2".to_owned(),
            source_name: "Chem".to_owned(),
            source_index: 2,
            chunk_index: 1,
            text: "Light and photosynthesis work.".to_owned(),
            label: "S2-1".to_owned(),
        },
        Chunk {
            source_id: "s1".to_owned(),
            source_name: "Bio".to_owned(),
            source_index: 1,
            chunk_index: 1,
            text: "An opening overview of plant life.".to_owned(),
            label: "S1-1".to_owned(),
        },
    ];
    let selected = select_chunks(&chunks, "photosynthesis light", 70)
        .iter()
        .map(|chunk| chunk.label.as_str())
        .collect::<Vec<_>>()
        .join("|");
    let rust_output = [
        normalize_text("\u{feff}  Alpha\t\u{00a0} beta  \r\n\r\n\r\n  Gamma  "),
        tokenize("The Photosynthesis — light café and cells!").join("|"),
        chunk_text("Alpha. Next sentence. Last bit.", 15).join("|"),
        selected,
        linkify_citations("Fact [S1-2] and [S3](https://example.test) [S2] [Sx]"),
        strip_citations("Fact [S1-2]  and [S2] [S3](#link)"),
    ]
    .join("\n");

    assert_eq!(rust_output, reference_output());
}
