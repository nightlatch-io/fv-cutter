//! Fonts installed on this computer, for the text tool's font list.

use fontdb::{Database, Source, Style};
use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

/// The files the last listing named. Only these may be read back.
#[derive(Default)]
pub struct InstalledFonts(Mutex<HashSet<PathBuf>>);

#[derive(serde::Serialize)]
pub struct InstalledFont {
  /// PostScript name, which is also how a project remembers the font.
  id: String,
  name: String,
  path: PathBuf,
}

fn weight_name(weight: u16) -> &'static str {
  match weight {
    0..=149 => " Thin",
    150..=249 => " ExtraLight",
    250..=349 => " Light",
    350..=449 => "",
    450..=549 => " Medium",
    550..=649 => " SemiBold",
    650..=749 => " Bold",
    750..=849 => " ExtraBold",
    _ => " Black",
  }
}

fn installed_fonts() -> Vec<InstalledFont> {
  let mut database = Database::new();
  database.load_system_fonts();
  let mut fonts = BTreeMap::new();
  for face in database.faces() {
    let path = match &face.source {
      Source::File(path) | Source::SharedFile(path, _) => path.clone(),
      Source::Binary(_) => continue,
    };
    let Some((family, _)) = face.families.first() else { continue };
    let slant = if face.style == Style::Normal { "" } else { " Italic" };
    let name = format!("{family}{}{slant}", weight_name(face.weight.0));
    fonts
      .entry(face.post_script_name.clone())
      .or_insert(InstalledFont { id: face.post_script_name.clone(), name, path });
  }
  let mut fonts: Vec<_> = fonts.into_values().collect();
  fonts.sort_by_key(|font| font.name.to_lowercase());
  fonts
}

#[tauri::command(async)]
pub fn list_installed_fonts(known: tauri::State<InstalledFonts>) -> Vec<InstalledFont> {
  let fonts = installed_fonts();
  if let Ok(mut paths) = known.0.lock() {
    *paths = fonts.iter().map(|font| font.path.clone()).collect();
  }
  fonts
}

#[tauri::command(async)]
pub fn read_installed_font(path: PathBuf, known: tauri::State<InstalledFonts>) -> Result<tauri::ipc::Response, String> {
  let listed = known.0.lock().map(|paths| paths.contains(&path)).unwrap_or(false);
  if !listed {
    return Err("not an installed font".into());
  }
  std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn listed_fonts_are_named_and_readable() {
    let fonts = installed_fonts();
    let ids: HashSet<_> = fonts.iter().map(|font| &font.id).collect();
    assert_eq!(ids.len(), fonts.len());
    for font in fonts.iter().take(5) {
      assert!(!font.id.is_empty() && !font.name.is_empty());
      assert!(std::fs::metadata(&font.path).is_ok());
    }
  }
}
