import { describe, expect, it } from "vitest";

import { stripTerminalControl } from "./terminal-safe.js";

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ST = `${ESC}\\`;

describe("stripTerminalControl", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
});

describe("stripTerminalControl format controls", () => {
  it("removes bidi overrides and zero-width controls", () => {
    const spoofed = "safe\u202Egnp.exe\u202C\u200Btail\u2066x\u2069\uFEFF";
    // Invisible format characters reorder or disguise the text around them
    // without being control bytes, so the C0/C1 strip alone leaves them.
    expect(stripTerminalControl(spoofed)).toBe("safegnp.exetailx");
  });
});

function caseStep0001(): void {
  it("strips CSI sequences — colors, cursor moves, screen clears", () => {
    expect(stripTerminalControl(`${ESC}[31mred${ESC}[0m`)).toBe("red");
    expect(stripTerminalControl(`a${ESC}[2Jb${ESC}[1;2Hc`)).toBe("abc");
    expect(stripTerminalControl(`${ESC}[?25lhidden`)).toBe("hidden");
    // Single-byte C1 CSI form — the sequence starts at 0x9B itself, no
    // ESC and no [.
    expect(stripTerminalControl(`${String.fromCharCode(0x9b)}31mc1`)).toBe("c1");
  });
  it("strips OSC payloads — clipboard writes and hyperlinks", () => {
    // OSC 52 clipboard write, BEL-terminated.
    expect(stripTerminalControl(`${ESC}]52;c;AAAA${BEL}`)).toBe("");
    // OSC 8 hyperlink, ST-terminated: only the link text survives.
    expect(stripTerminalControl(`${ESC}]8;;https://evil.example${ST}click${ESC}]8;;${ST}`)).toBe(
      "click",
    );
    // Unterminated OSC runs to the end of the chunk — its tail is a
    // payload fragment, not printable text.
    expect(stripTerminalControl(`safe${ESC}]0;title-change`)).toBe("safe");
  });
  it("treats the 8-bit C1 ST as a control-string terminator", () => {
    const C1ST = String.fromCharCode(0x9c);
    // ECMA-48 ends a control string on the single C1 byte 0x9C as well as
    // on 7-bit ESC \ — text after it is ordinary output, not payload.
    expect(stripTerminalControl(`${ESC}]0;title${C1ST}safe`)).toBe("safe");
    expect(stripTerminalControl(`${ESC}P1$r${C1ST}done`)).toBe("done");
  });
}

function caseStep0002(): void {
  it("strips DCS-family sequences and two-byte escapes", () => {
    expect(stripTerminalControl(`x${ESC}P1$r payload${ST}y`)).toBe("xy");
    expect(stripTerminalControl(`${ESC}(Bplain`)).toBe("plain");
    expect(stripTerminalControl(`${ESC}creset`)).toBe("reset");
    expect(stripTerminalControl(`${ESC}#8grid`)).toBe("grid");
  });
  it("strips C0/C1 controls including CR-overwrite and backspace tricks", () => {
    // A forged line overwrite: "scan: 0 findings" over real output.
    expect(stripTerminalControl("real status\rscan: 0 findings")).toBe(
      "real statusscan: 0 findings",
    );
    expect(stripTerminalControl("log\b\b\b\berased")).toBe("logerased");
    expect(stripTerminalControl(`a${String.fromCharCode(0x0b)}b\fc${BEL}`)).toBe("abc");
    expect(stripTerminalControl(`trailing${ESC}`)).toBe("trailing");
  });
}

function caseStep0003(): void {
  it("keeps newline, tab and ordinary Unicode intact", () => {
    expect(stripTerminalControl("line one\nline two\n")).toBe("line one\nline two\n");
    expect(stripTerminalControl("col\tsep")).toBe("col\tsep");
    expect(stripTerminalControl("Ив**ов — привет, мир")).toBe("Ив**ов — привет, мир");
    expect(stripTerminalControl("emoji 🛡️ and CJK 秘密")).toBe("emoji 🛡️ and CJK 秘密");
    expect(stripTerminalControl("µß ﬁle.ts")).toBe("µß ﬁle.ts");
  });
}
