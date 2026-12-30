import katex from 'katex';
import 'katex/contrib/mhchem';

export const KATEX_MACROS: Record<string, string> = {
  '\\degree': '^\\circ',
  '\\degC': '^\\circ\\text{C}',
  '\\celsius': '^\\circ\\text{C}',
  '\\angstrom': '\\text{\\AA}',
  '\\ohm': '\\Omega',
  '\\micro': '\\mu',
  '\\R': '\\mathbb{R}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\Q': '\\mathbb{Q}',
  '\\C': '\\mathbb{C}',
  '\\coloneqq': ':=',
  '\\abs': '\\left|#1\\right|',
  '\\norm': '\\left\\|#1\\right\\|',
  '\\bm': '\\boldsymbol{#1}',
};

export const KATEX_BASE_OPTIONS = {
  throwOnError: false,
  strict: false,
  trust: true,
  macros: KATEX_MACROS,
};

const MATH_ENV_NAMES = new Set([
  'align',
  'align*',
  'aligned',
  'alignat',
  'alignat*',
  'equation',
  'equation*',
  'gather',
  'gather*',
  'gathered',
  'multline',
  'multline*',
  'cases',
  'rcases',
  'matrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'smallmatrix',
  'array',
  'split',
]);

const BRACED_MATH_CMDS = new Set([
  'frac',
  'dfrac',
  'tfrac',
  'cfrac',
  'sqrt',
  'ce',
  'pu',
  'vec',
  'hat',
  'bar',
  'overline',
  'widehat',
  'widetilde',
  'overrightarrow',
  'overleftarrow',
  'dot',
  'ddot',
  'mathrm',
  'mathbf',
  'mathit',
  'mathcal',
  'mathbb',
  'mathfrak',
  'mathsf',
  'mathtt',
  'boldsymbol',
  'operatorname',
  'binom',
  'dbinom',
  'tbinom',
  'cancel',
  'bcancel',
  'xcancel',
  'stackrel',
  'overset',
  'underset',
]);

const STANDALONE_MATH_SYMBOLS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta',
  'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'varpi',
  'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega',
  'infty', 'partial', 'nabla', 'forall', 'exists', 'nexists', 'emptyset', 'varnothing',
  'in', 'notin', 'subset', 'subseteq', 'supset', 'supseteq', 'cup', 'cap', 'setminus',
  'times', 'div', 'cdot', 'ast', 'star', 'pm', 'mp', 'oplus', 'otimes', 'circ', 'bullet',
  'leq', 'le', 'geq', 'ge', 'neq', 'ne', 'approx', 'equiv', 'sim', 'simeq', 'cong', 'propto',
  'll', 'gg', 'perp', 'parallel', 'angle', 'triangle',
  'rightarrow', 'to', 'leftarrow', 'gets', 'leftrightarrow', 'Rightarrow', 'implies',
  'Leftarrow', 'Leftrightarrow', 'iff', 'rightleftharpoons', 'leftharpoons',
  'uparrow', 'downarrow', 'updownarrow', 'mapsto',
  'degree', 'degC', 'celsius', 'angstrom', 'ohm', 'micro',
  'sum', 'prod', 'int', 'iint', 'iiint', 'oint', 'lim', 'log', 'ln', 'exp',
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
]);

export function readBalancedBraces(src: string, openIdx: number): { inner: string; endIdx: number } | null {
  if (src[openIdx] !== '{') return null;
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { inner: src.slice(openIdx + 1, i), endIdx: i + 1 };
    }
    i++;
  }
  return null;
}

export function normalizeMathEnvironment(tex: string): string {
  let out = tex.trim();
  // Map top-level LaTeX environments unsupported directly inside KaTeX math mode
  out = out
    .replace(/\\begin\{align\*?\}/g, '\\begin{aligned}')
    .replace(/\\end\{align\*?\}/g, '\\end{aligned}')
    .replace(/\\begin\{gather\*?\}/g, '\\begin{gathered}')
    .replace(/\\end\{gather\*?\}/g, '\\end{gathered}')
    .replace(/\\begin\{multline\*?\}/g, '\\begin{aligned}')
    .replace(/\\end\{multline\*?\}/g, '\\end{aligned}')
    .replace(/\\begin\{equation\*?\}/g, '')
    .replace(/\\end\{equation\*?\}/g, '');
  return out.trim();
}

function consumeMathCommandWithArgs(src: string, startIdx: number): number | null {
  const m = src.slice(startIdx).match(/^\\([a-zA-Z]+)/);
  if (!m) return null;
  const cmd = m[1];
  let pos = startIdx + m[0].length;

  if (BRACED_MATH_CMDS.has(cmd)) {
    // Allow optional [...] (e.g. \sqrt[3]{...})
    while (pos < src.length) {
      while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t')) pos++;
      if (src[pos] === '[') {
        const closeBracket = src.indexOf(']', pos + 1);
        if (closeBracket !== -1) {
          pos = closeBracket + 1;
          continue;
        }
      }
      break;
    }
    let argCount = 0;
    const expectedMax = cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac' || cmd === 'binom' || cmd === 'dbinom' || cmd === 'tbinom' || cmd === 'stackrel' || cmd === 'overset' || cmd === 'underset' ? 2 : 1;
    while (argCount < expectedMax) {
      let probe = pos;
      while (probe < src.length && (src[probe] === ' ' || src[probe] === '\t')) probe++;
      if (src[probe] === '{') {
        const balanced = readBalancedBraces(src, probe);
        if (balanced) {
          pos = balanced.endIdx;
          argCount++;
          continue;
        }
      }
      break;
    }
    if (argCount === 0) return null;
    // Consume trailing exponents/subscripts like \text{N m}^{-2} or \frac{a}{b}^{2}
    while (pos < src.length) {
      const subSup = src.slice(pos).match(/^(?:\^|_)(?:\{[^}]*\}|[a-zA-Z0-9])/);
      if (!subSup) break;
      pos += subSup[0].length;
    }
    return pos;
  }

  if (STANDALONE_MATH_SYMBOLS.has(cmd)) {
    // Do not treat bare English words after \text as standalone math unless followed by ^/_
    while (pos < src.length) {
      const subSup = src.slice(pos).match(/^(?:\^|_)(?:\{[^}]*\}|[a-zA-Z0-9])/);
      if (!subSup) break;
      pos += subSup[0].length;
    }
    return pos;
  }

  // \text{...} or \textrm{...} followed directly by ^{...} or _{...} (e.g. \text{N m}^{-2})
  if (cmd === 'text' || cmd === 'textrm') {
    let probe = pos;
    while (probe < src.length && (src[probe] === ' ' || src[probe] === '\t')) probe++;
    if (src[probe] === '{') {
      const balanced = readBalancedBraces(src, probe);
      if (balanced && /^\s*(?:\^|_)(?:\{[^}]*\}|[a-zA-Z0-9])/.test(src.slice(balanced.endIdx))) {
        let endPos = balanced.endIdx;
        while (endPos < src.length) {
          const subSup = src.slice(endPos).match(/^\s*(?:\^|_)(?:\{[^}]*\}|[a-zA-Z0-9])/);
          if (!subSup) break;
          endPos += subSup[0].length;
        }
        return endPos;
      }
    }
  }

  return null;
}

function wrapBareMathInPlainSegment(segment: string): string {
  if (!segment) return segment;

  // 1. Wrap standalone math environments (e.g. \begin{align*}...\end{align*}, \begin{cases}...\end{cases}) in $$...$$
  let out = '';
  let i = 0;
  while (i < segment.length) {
    const beginMatch = segment.slice(i).match(/^\\begin\{([a-zA-Z*]+)\}/);
    if (beginMatch && MATH_ENV_NAMES.has(beginMatch[1])) {
      const envName = beginMatch[1];
      const endTok = `\\end{${envName}}`;
      const endIdx = segment.indexOf(endTok, i + beginMatch[0].length);
      if (endIdx !== -1) {
        const block = segment.slice(i, endIdx + endTok.length);
        out += `$$${normalizeMathEnvironment(block)}$$`;
        i = endIdx + endTok.length;
        continue;
      }
    }

    // 2. Skip double-backslash linebreaks or escaped punctuation so we don't misparse \\ followed by a command
    if (segment.startsWith('\\\\', i)) {
      // Check if it looks like double-escaped delimiter \\(...\\) or \\[...\\]
      const doubleDelim = segment.slice(i).match(/^\\\\(\(|\[)([\s\S]*?)\\\\(\)|\])/);
      if (doubleDelim && ((doubleDelim[1] === '(' && doubleDelim[3] === ')') || (doubleDelim[1] === '[' && doubleDelim[3] === ']'))) {
        const inner = doubleDelim[2];
        const openD = doubleDelim[1] === '[' ? '\\[' : '\\(';
        const closeD = doubleDelim[3] === ']' ? '\\]' : '\\)';
        // Avoid wrapping plain choice headers like \\ (a) unless it contains math tokens
        if (!/^\s*[a-dA-D1-4]\s*$/.test(inner)) {
          out += `${openD}${inner}${closeD}`;
          i += doubleDelim[0].length;
          continue;
        }
      }
      out += '\\\\';
      i += 2;
      continue;
    }

    // 3. Wrap bare math command + args (e.g. \frac{1}{2}, \ce{H2SO4}, \alpha, \times)
    if (segment[i] === '\\') {
      const cmdEnd = consumeMathCommandWithArgs(segment, i);
      if (cmdEnd && cmdEnd > i) {
        out += `$${segment.slice(i, cmdEnd)}$`;
        i = cmdEnd;
        continue;
      }
    }

    // 4. Wrap bare braced superscript/subscript tokens like 10^{-15}, x^{2}, H_{2}O, 90^\circ
    if (/[A-Za-z0-9)\]]/.test(segment[i])) {
      const subSupMatch = segment
        .slice(i)
        .match(/^[A-Za-z0-9]+(?:\.[0-9]+)?(?:\s*(?:\^(?:\{[^}\r\n]+\}|\\circ)|_\{[^}\r\n]+\}))+/);
      if (subSupMatch) {
        out += `$${subSupMatch[0]}$`;
        i += subSupMatch[0].length;
        continue;
      }
    }

    out += segment[i];
    i++;
  }

  return out;
}

/**
 * Normalizes a question/explanation string so KaTeX renders:
 * - Delimited math ($$...$$, \[...\], $...$, \(...\)) including align/equation environments
 * - Unwrapped LaTeX commands (\frac, \sqrt, \ce, \pu, Greek letters, operators)
 * - Unwrapped braced exponents/subscripts (10^{-15}, H_{2}O)
 * while leaving <diagram>...</diagram> blocks and prose formatting commands intact.
 */
export function preprocessLatexText(raw: string): string {
  if (!raw) return '';
  const str = String(raw);

  // Preserve <diagram ...>...</diagram> blocks untouched
  const diagrams: string[] = [];
  const withoutDiagrams = str.replace(/<diagram[\s\S]*?<\/diagram>/gi, (m) => {
    const idx = diagrams.push(m) - 1;
    return `\x00D${idx}\x00`;
  });

  // Match existing delimited math expressions (allowing \$ escapes inside $...$, and multiline in $$ / \[ / \()
  const existingMathRe = /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?<!\\)\$(?!\$)(?:[^$\r\n\\]|\\.)+?(?<!\\)\$|\\\([\s\S]*?\\\))/g;

  let out = '';
  let last = 0;
  for (const m of withoutDiagrams.matchAll(existingMathRe)) {
    const start = m.index ?? 0;
    if (start > last) {
      out += wrapBareMathInPlainSegment(withoutDiagrams.slice(last, start));
    }
    const token = m[0];
    if (token.startsWith('$$')) {
      out += `$$${normalizeMathEnvironment(token.slice(2, -2))}$$`;
    } else if (token.startsWith('\\[')) {
      out += `\\[${normalizeMathEnvironment(token.slice(2, -2))}\\]`;
    } else if (token.startsWith('\\(')) {
      out += `\\(${normalizeMathEnvironment(token.slice(2, -2))}\\)`;
    } else {
      out += `$${normalizeMathEnvironment(token.slice(1, -1))}$`;
    }
    last = start + token.length;
  }
  if (last < withoutDiagrams.length) {
    out += wrapBareMathInPlainSegment(withoutDiagrams.slice(last));
  }

  return out.replace(/\x00D(\d+)\x00/g, (_, idx) => diagrams[Number(idx)] ?? '');
}

export function renderInlineKatexString(raw: string, displayMode = false): string {
  try {
    return katex.renderToString(normalizeMathEnvironment(raw), {
      ...KATEX_BASE_OPTIONS,
      displayMode,
      output: 'html',
    });
  } catch {
    return raw;
  }
}
