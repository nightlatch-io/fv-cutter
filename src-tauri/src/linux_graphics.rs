//! Works around a WebKitGTK and NVIDIA fault that freezes the window on Linux.
//!
//! With WebKit's DMABUF renderer on, every window resize leaves about 160
//! graphics sync handles open in the web process. At the desktop's usual limit
//! of 1024 open files, drawing stops, part of the window stays blank and the
//! process spins. Seen with WebKitGTK 2.52.6 and NVIDIA driver 580 on X11;
//! turning off explicit sync did not help. The other renderer does not leak.

use std::ffi::OsStr;
use std::path::Path;

const DISABLE_DMABUF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

/// A value the user set wins, so `WEBKIT_DISABLE_DMABUF_RENDERER=0` turns the
/// faster renderer back on. The driver is looked for, not the primary GPU: on
/// laptops with two GPUs the NVIDIA one often draws without being primary.
fn should_disable_dmabuf(user_value: Option<&OsStr>, nvidia_driver_loaded: bool) -> bool {
  user_value.is_none() && nvidia_driver_loaded
}

/// Must run before the webview, or any other thread, starts.
pub fn apply_workarounds() {
  let nvidia_driver_loaded = Path::new("/sys/module/nvidia").exists();
  if should_disable_dmabuf(std::env::var_os(DISABLE_DMABUF).as_deref(), nvidia_driver_loaded) {
    std::env::set_var(DISABLE_DMABUF, "1");
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn disables_dmabuf_only_with_the_nvidia_driver() {
    assert!(should_disable_dmabuf(None, true));
    assert!(!should_disable_dmabuf(None, false));
  }

  #[test]
  fn keeps_the_value_the_user_set() {
    assert!(!should_disable_dmabuf(Some(OsStr::new("0")), true));
    assert!(!should_disable_dmabuf(Some(OsStr::new("1")), true));
  }
}
