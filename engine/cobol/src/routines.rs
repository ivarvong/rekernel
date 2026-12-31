// SPDX-License-Identifier: MIT
//! The library routines that a program reaches with CALL: CBL_TOUPPER, C$JUSTIFY, SYSTEM and others.
use crate::ir::{Arg, Expr};
use crate::vm::{R, Vm};

/// Runs the routine of that name. False if there is none.
pub fn call(vm: &mut Vm, name: &str, args: &[Arg]) -> R<bool> {
    let name = name.to_ascii_uppercase();
    // Where an argument lies in memory, and its text
    let mut at = |k: usize| match args.get(k).and_then(|a| a.what.as_ref()) {
        Some(crate::ir::Opnd::Ref(r)) => vm.at(r).map(Some),
        _ => Ok(None),
    };
    let (a, b) = (at(0)?, at(1)?);
    let text = |vm: &mut Vm, k: usize| -> R<String> {
        let Some(o) = args.get(k).and_then(|a| a.what.as_ref()) else { return Ok(String::new()) };
        Ok(String::from_utf8_lossy(&vm.val(o)?.b).trim_end_matches([' ', '\0']).to_string())
    };
    let count = |vm: &mut Vm, k: usize, most: usize| -> R<usize> {
        let Some(o) = args.get(k).and_then(|a| a.what.as_ref()) else { return Ok(most) };
        Ok((vm.int(&Expr::O(o.clone()))?.max(0) as usize).min(most))
    };
    let mut code = 0;
    match name.as_str() {
        "SYSTEM" => {
            let c = text(vm, 0)?;
            vm.flush();
            let Some(r) = vm.host.system(&c) else { return Ok(false) };
            code = r;
        }
        "C$TOUPPER" | "CBL_TOUPPER" | "C$TOLOWER" | "CBL_TOLOWER" => {
            if let Some((a, n)) = a {
                let n = count(vm, 1, n)?;
                let part = &mut vm.mem[a..a + n];
                if name.ends_with("UPPER") { part.make_ascii_uppercase() } else { part.make_ascii_lowercase() }
            }
        }
        "CBL_AND" | "CBL_OR" | "CBL_XOR" | "CBL_NOR" | "CBL_EQ" | "CBL_IMP" | "CBL_NIMP" => {
            if let (Some((a, n)), Some((b, m))) = (a, b) {
                for k in 0..count(vm, 2, n.min(m))? {
                    let (x, y) = (vm.mem[a + k], vm.mem[b + k]);
                    vm.mem[b + k] = match &name[4..] {
                        "AND" => x & y,
                        "OR" => x | y,
                        "XOR" => x ^ y,
                        "NOR" => !(x | y),
                        "EQ" => !(x ^ y),
                        "IMP" => !x | y,
                        _ => x & !y,
                    };
                }
            }
        }
        "C$NARG" => {
            let n = i32::from_le_bytes(vm.mem[88..92].try_into().unwrap());
            if let Some(crate::ir::Opnd::Ref(r)) = args.first().and_then(|a| a.what.as_ref()) {
                vm.store_dec(crate::num::Dec::int(n as i128), r)?;
            }
        }
        "CBL_NOT" => {
            if let Some((a, n)) = a {
                for k in 0..count(vm, 1, n)? {
                    vm.mem[a + k] ^= 0xff;
                }
            }
        }
        "C$JUSTIFY" => {
            if let Some((a, n)) = a {
                let how = text(vm, 1)?;
                let s = vm.mem[a..a + n].trim_ascii_matches_spaces().to_vec();
                let left = match how.as_bytes().first() {
                    Some(b'L') => 0,
                    Some(b'C') => (n - s.len()) / 2,
                    _ => n - s.len(),
                };
                vm.mem[a..a + n].fill(b' ');
                vm.mem[a + left..a + left + s.len()].copy_from_slice(&s);
            }
        }
        "CBL_DELETE_FILE" | "C$DELETE" => {
            let f = text(vm, 0)?;
            code = if vm.host.remove(&f) { 0 } else { 128 };
        }
        "CBL_CHECK_FILE_EXIST" => {
            let f = text(vm, 0)?;
            code = if vm.host.read(&f).is_some() { 0 } else { 35 };
        }
        // Time stands still for a program here
        "C$SLEEP" | "CBL_OC_NANOSLEEP" | "CBL_GC_NANOSLEEP" => {}
        _ => return Ok(false),
    }
    vm.set_return_code(code);
    vm.exc = 0;
    Ok(true)
}

trait Spaces {
    fn trim_ascii_matches_spaces(&self) -> &[u8];
}
impl Spaces for [u8] {
    fn trim_ascii_matches_spaces(&self) -> &[u8] {
        let from = self.iter().position(|c| *c != b' ').unwrap_or(self.len());
        let to = self.iter().rposition(|c| *c != b' ').map_or(from, |p| p + 1);
        &self[from..to]
    }
}
