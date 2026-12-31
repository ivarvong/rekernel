// SPDX-License-Identifier: MIT
//! Words to tokens.
use crate::pre::{Res, Word};

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Word(String),
    Num(String), // digits with a "." at most, or a floating-point literal
    Str(Vec<u8>),
    Sym(&'static str),
    Pic(String),
    Dot,
    Eof,
}
#[derive(Clone, Debug)]
pub struct Token {
    pub t: Tok,
    pub line: u32,
    pub glued: bool,
    pub comma: bool,
}

fn text(s: &str) -> Vec<u8> {
    s.chars().map(|c| c as u32 as u8).collect()
}
fn unquote(s: &str) -> Vec<u8> {
    let q = &s[..1];
    text(&s[1..s.len() - 1].replace(&format!("{q}{q}"), q))
}

pub fn lex(w: &[Word], comma: bool) -> Res<Vec<Token>> {
    let mut out: Vec<Token> = Vec::with_capacity(w.len() * 5 / 4);
    let mut i = 0;
    while i < w.len() {
        let (t, line, mut glued, mut comma_before) = (&w[i].t, w[i].line, w[i].glued, w[i].comma);
        i += 1;
        macro_rules! push {
            ($t:expr) => {{
                out.push(Token { t: $t, line, glued, comma: comma_before });
                #[allow(unused_assignments)]
                {
                    glued = true;
                    comma_before = false;
                }
            }};
        }
        let up = t.to_ascii_uppercase();
        let first = t.chars().next().unwrap();
        if first == '"' || first == '\'' {
            push!(Tok::Str(unquote(t)));
            continue;
        }
        if t.len() > 2 && t.ends_with(['"', '\'']) && t.contains(['"', '\'']) && !up.starts_with(['"', '\'']) {
            let p = t.find(['"', '\'']).unwrap();
            let body = &t[p + 1..t.len() - 1];
            match &up[..p] {
                "X" => {
                    if body.len() % 2 != 0 || !body.chars().all(|c| c.is_ascii_hexdigit()) {
                        return Err(format!("line {line}: a hexadecimal literal with something else in it"));
                    }
                    push!(Tok::Str((0..body.len() / 2).map(|k| u8::from_str_radix(&body[2 * k..2 * k + 2], 16).unwrap()).collect()));
                }
                "Z" => {
                    let mut b = text(body);
                    b.push(0);
                    push!(Tok::Str(b));
                }
                "H" => push!(Tok::Num(u64::from_str_radix(body, 16).map_err(|_| format!("line {line}: a hexadecimal literal with something else in it"))?.to_string())),
                "B" => push!(Tok::Num(u64::from_str_radix(body, 2).map_err(|_| format!("line {line}: a binary literal with something else in it"))?.to_string())),
                _ => push!(Tok::Str(text(body))),
            }
            continue;
        }
        if up == "PIC" || up == "PICTURE" {
            push!(Tok::Word("PIC".into()));
            if w.get(i).is_some_and(|x| x.t.eq_ignore_ascii_case("IS")) {
                i += 1;
            }
            let mut p = String::new();
            while i < w.len() && (p.is_empty() || w[i].glued) && w[i].t != "." {
                p += &w[i].t;
                i += 1;
            }
            if p.is_empty() {
                return Err(format!("line {line}: PICTURE without a picture"));
            }
            out.push(Token { t: Tok::Pic(p), line, glued: false, comma: false });
            continue;
        }
        if t == "." {
            push!(Tok::Dot);
            continue;
        }
        let c: Vec<char> = t.chars().collect();
        let mut k = 0;
        while k < c.len() {
            let x = c[k];
            let two: String = c[k..(k + 2).min(c.len())].iter().collect();
            let sym = match two.as_str() {
                "**" => Some("**"),
                "<=" => Some("<="),
                ">=" => Some(">="),
                "<>" => Some("<>"),
                "==" => Some("=="),
                _ => None,
            };
            if let Some(s) = sym {
                push!(Tok::Sym(s));
                k += 2;
                continue;
            }
            let one = match x {
                '(' => "(",
                ')' => ")",
                ':' => ":",
                '=' => "=",
                '<' => "<",
                '>' => ">",
                '+' => "+",
                '-' => "-",
                '*' => "*",
                '/' => "/",
                '&' => "&",
                _ => "",
            };
            if !one.is_empty() {
                push!(Tok::Sym(one));
                k += 1;
                continue;
            }
            if x.is_ascii_alphanumeric() || x == '_' || !comma && x == '.' && c.get(k + 1).is_some_and(|d| d.is_ascii_digit()) || comma && x == ',' && c.get(k + 1).is_some_and(|d| d.is_ascii_digit()) || x as u32 > 127 {
                let from = k;
                // A name or a number?
                let mut e = k;
                while e < c.len() && (c[e].is_ascii_alphanumeric() || matches!(c[e], '-' | '_') || c[e] as u32 > 127) {
                    e += 1;
                }
                let run: String = c[from..e].iter().collect();
                if run.chars().any(|d| !d.is_ascii_digit() && d != '-') && !(x.is_ascii_digit() && run.to_ascii_uppercase().trim_start_matches(|d: char| d.is_ascii_digit()).starts_with('E') && false) {
                    if run.ends_with('-') {
                        return Err(format!("line {line}: {run} is not a name"));
                    }
                    let named = |t: &Token| matches!(&t.t, Tok::Word(w) if w == "PROGRAM-ID");
                    let n = out.len();
                    if n > 1 && matches!(out[n - 1].t, Tok::Dot) && named(&out[n - 2]) || n > 0 && named(&out[n - 1]) {
                        push!(Tok::Str(run.into())); // CALL needs its capitals and small letters
                    } else {
                        push!(Tok::Word(run.to_ascii_uppercase()));
                    }
                    k = e;
                    continue;
                }
                let mut s = String::new();
                let mut e = from;
                let mut point = false;
                while e < c.len() {
                    let d = c[e];
                    if d.is_ascii_digit() {
                        s.push(d);
                    } else if !point && d == if comma { ',' } else { '.' } && c.get(e + 1).is_some_and(|d| d.is_ascii_digit()) {
                        s.push('.');
                        point = true;
                    } else {
                        break;
                    }
                    e += 1;
                }
                if point && matches!(c.get(e), Some('E' | 'e')) {
                    let mut f = e + 1;
                    if matches!(c.get(f), Some('+' | '-')) {
                        f += 1;
                    }
                    if c.get(f).is_some_and(|d| d.is_ascii_digit()) {
                        while f < c.len() && c[f].is_ascii_digit() {
                            f += 1;
                        }
                        s.extend(&c[e..f]);
                        e = f;
                    }
                }
                push!(Tok::Num(s));
                k = e;
                continue;
            }
            if x == ',' || x == ';' {
                comma_before |= x == ',';
                k += 1;
                continue;
            }
            if x == '.' {
                push!(Tok::Dot);
                k += 1;
                continue;
            }
            return Err(format!("line {line}: {t} has a character that COBOL doesn't know"));
        }
    }
    let line = out.last().map_or(0, |t| t.line);
    out.push(Token { t: Tok::Eof, line, glued: false, comma: false });
    Ok(out)
}

/// Words that end a list of operands.
pub fn reserved(w: &str) -> bool {
    const R: &str = " ACCEPT ACCESS ADD ADDRESS ADVANCING AFTER ALL ALPHABET ALPHABETIC ALPHABETIC-LOWER ALPHABETIC-UPPER ALPHANUMERIC ALPHANUMERIC-EDITED ALSO ALTER ALTERNATE AND ANY ARE AREA AREAS ASCENDING ASSIGN AT AUTHOR BEFORE BINARY BLANK BLOCK BOTTOM BY CALL CANCEL CF CH CHARACTER CHARACTERS CLASS CLOSE CODE CODE-SET COLLATING COLUMN COMMA COMMON COMP COMP-1 COMP-2 COMP-3 COMP-4 COMP-5 COMP-X COMPUTATIONAL COMPUTATIONAL-3 COMPUTATIONAL-5 COMPUTE CONFIGURATION CONTAINS CONTENT CONTINUE CONTROL CONTROLS CONVERTING COPY CORR CORRESPONDING COUNT CURRENCY DATA DATE DAY DAY-OF-WEEK DE DEBUGGING DECIMAL-POINT DECLARATIVES DELETE DELIMITED DELIMITER DEPENDING DESCENDING DETAIL DISPLAY DIVIDE DIVISION DOWN DUPLICATES DYNAMIC ELSE END END-ACCEPT END-ADD END-CALL END-COMPUTE END-DELETE END-DISPLAY END-DIVIDE END-EVALUATE END-IF END-MULTIPLY END-OF-PAGE END-PERFORM END-READ END-RETURN END-REWRITE END-SEARCH END-START END-STRING END-SUBTRACT END-UNSTRING END-WRITE ENVIRONMENT EOP EQUAL EQUALS ERROR EVALUATE EVERY EXCEPTION EXIT EXTEND EXTERNAL FALSE FD FILE FILE-CONTROL FILLER FINAL FIRST FOOTING FOR FROM FUNCTION GENERATE GIVING GLOBAL GO GOBACK GREATER GROUP HEADING HIGH-VALUE HIGH-VALUES I-O I-O-CONTROL IDENTIFICATION IF IN INDEX INDEXED INDICATE INITIAL INITIALIZE INITIATE INPUT INPUT-OUTPUT INSPECT INSTALLATION INTO INVALID IS JUST JUSTIFIED KEY LABEL LAST LEADING LEFT LENGTH LESS LIMIT LIMITS LINAGE LINAGE-COUNTER LINE LINE-COUNTER LINES LINKAGE LOCAL-STORAGE LOCK LOW-VALUE LOW-VALUES MEMORY MERGE MODE MOVE MULTIPLE MULTIPLY NATIVE NEGATIVE NEXT NO NOT NULL NULLS NUMBER NUMERIC NUMERIC-EDITED OBJECT-COMPUTER OCCURS OF OFF OMITTED ON OPEN OPTIONAL OR ORDER ORGANIZATION OTHER OUTPUT OVERFLOW PACKED-DECIMAL PADDING PAGE PAGE-COUNTER PERFORM PF PH PIC PICTURE PLUS POINTER POSITION POSITIVE PRESENT PRINTING PROCEDURE PROCEDURES PROCEED PROGRAM PROGRAM-ID QUOTE QUOTES RANDOM RD READ RECORD RECORDS REDEFINES REEL REFERENCE REFERENCES RELATIVE RELEASE REMAINDER REMOVAL RENAMES REPLACE REPLACING REPORT REPORTING REPORTS REPOSITORY RESERVE RESET RETURN RETURNING REVERSED REWIND REWRITE RF RH RIGHT ROUNDED RUN SAME SD SEARCH SECTION SECURITY SEGMENT SELECT SENTENCE SEPARATE SEQUENCE SEQUENTIAL SET SIGN SIZE SORT SORT-MERGE SOURCE SOURCE-COMPUTER SPACE SPACES SPECIAL-NAMES STANDARD STANDARD-1 STANDARD-2 START STATUS STOP STRING SUBTRACT SUM SUPPRESS SYMBOLIC SYNC SYNCHRONIZED TALLYING TAPE TERMINATE TEST THAN THEN THROUGH THRU TIME TIMES TO TOP TRAILING TRUE TYPE UNIT UNLOCK UNSTRING UNTIL UP UPON USAGE USE USING VALUE VALUES VARYING WHEN WITH WORKING-STORAGE WRITE ZERO ZEROES ZEROS ";
    R.contains(&format!(" {w} "))
}
