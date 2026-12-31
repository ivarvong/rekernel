// SPDX-License-Identifier: MIT
//! Every open case, against what GnuCOBOL 3.2 gave.
use std::process::Command;

#[test]
fn open_cases() {
    let o = Command::new(env!("CARGO_BIN_EXE_cob")).args(["test", concat!(env!("CARGO_MANIFEST_DIR"), "/tests/cases")]).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stdout));
}
