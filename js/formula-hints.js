/* =====================================================================
 *  KAM Sheets - formula editing helpers (no DOM, testable in Node)
 *  - analyze():   where is the caret inside a formula (string? which call? which argument? name being typed?)
 *  - suggest():   function-name autocomplete
 *  - SIGNATURES:  argument hints
 *  - scanRefs():  tolerant reference scanner (works on half-typed formulas, unlike the parser)
 *  - autoClose(): add missing closing parentheses on commit
 * ===================================================================== */
(function (root) {
    'use strict';
    const F = root.KSFormula || (typeof require !== 'undefined' ? require('./formula.js') : null);

    // args: names shown in the hint, optional ones are wrapped in [..]. rep = number of trailing args that repeat.
    const S = (args, desc, rep = 0) => ({ args, desc, rep });
    const SIGNATURES = {
        ABS: S(['value'], 'Absolute value'),
        ARRAYFORMULA: S(['array_expression'], 'Lets an expression work on whole ranges'),
        AND: S(['logical1', '[logical2]', '…'], 'TRUE when every argument is true', 1),
        AVERAGE: S(['value1', '[value2]', '…'], 'Average of numbers', 1),
        AVERAGEIF: S(['range', 'criterion', '[average_range]'], 'Average of cells that match a condition'),
        AVERAGEIFS: S(['average_range', 'criteria_range1', 'criterion1', '[criteria_range2]', '[criterion2]', '…'], 'Average with several conditions', 2),
        COLUMN: S(['[reference]'], 'Column number of a reference'),
        COLUMNS: S(['range'], 'Number of columns in a range'),
        CONCAT: S(['text1', '[text2]', '…'], 'Joins text', 1),
        CONCATENATE: S(['text1', '[text2]', '…'], 'Joins text', 1),
        COUNT: S(['value1', '[value2]', '…'], 'Counts numbers', 1),
        COUNTA: S(['value1', '[value2]', '…'], 'Counts non-empty cells', 1),
        COUNTBLANK: S(['range'], 'Counts empty cells'),
        COUNTIF: S(['range', 'criterion'], 'Counts cells that match a condition'),
        COUNTIFS: S(['criteria_range1', 'criterion1', '[criteria_range2]', '[criterion2]', '…'], 'Counts with several conditions', 2),
        FIND: S(['find_text', 'within_text', '[start_num]'], 'Position of text (case-sensitive)'),
        FILTER: S(['range', 'condition', '[if_empty]'], 'Rows where the condition is TRUE (spills)'),
        IF: S(['condition', 'value_if_true', '[value_if_false]'], 'One value if true, another if false'),
        IFERROR: S(['value', 'value_if_error'], 'Replaces any error with a value'),
        IFNA: S(['value', 'value_if_na'], 'Replaces #N/A with a value'),
        IFS: S(['condition1', 'value1', '[condition2]', '[value2]', '…'], 'First value whose condition is true', 2),
        INDEX: S(['range', 'row_num', '[column_num]'], 'Value at a row/column of a range'),
        INT: S(['value'], 'Rounds down to an integer'),
        ISBLANK: S(['value'], 'TRUE if the cell is empty'),
        ISERROR: S(['value'], 'TRUE if the value is any error'),
        ISNA: S(['value'], 'TRUE if the value is #N/A'),
        ISNUMBER: S(['value'], 'TRUE if the value is a number'),
        ISTEXT: S(['value'], 'TRUE if the value is text'),
        LEFT: S(['text', '[num_chars]'], 'First characters of text'),
        LEN: S(['text'], 'Length of text'),
        LOWER: S(['text'], 'Lowercase'),
        MATCH: S(['search_key', 'range', '[match_type]'], 'Position of a value in a range'),
        MAX: S(['value1', '[value2]', '…'], 'Largest number', 1),
        MAXIFS: S(['max_range', 'criteria_range1', 'criterion1', '[criteria_range2]', '[criterion2]', '…'], 'Largest value that matches conditions', 2),
        MEDIAN: S(['value1', '[value2]', '…'], 'Middle value', 1),
        MID: S(['text', 'start_num', 'num_chars'], 'Part of text from a position'),
        MIN: S(['value1', '[value2]', '…'], 'Smallest number', 1),
        MINIFS: S(['min_range', 'criteria_range1', 'criterion1', '[criteria_range2]', '[criterion2]', '…'], 'Smallest value that matches conditions', 2),
        MOD: S(['dividend', 'divisor'], 'Remainder after division'),
        NOT: S(['logical'], 'Reverses TRUE/FALSE'),
        OR: S(['logical1', '[logical2]', '…'], 'TRUE when any argument is true', 1),
        POWER: S(['base', 'exponent'], 'Base raised to a power'),
        PRODUCT: S(['value1', '[value2]', '…'], 'Multiplies numbers', 1),
        PROPER: S(['text'], 'Capitalises Each Word'),
        REPT: S(['text', 'number_times'], 'Repeats text'),
        RIGHT: S(['text', '[num_chars]'], 'Last characters of text'),
        ROUND: S(['value', '[places]'], 'Rounds to a number of decimals'),
        ROUNDDOWN: S(['value', '[places]'], 'Rounds towards zero'),
        ROUNDUP: S(['value', '[places]'], 'Rounds away from zero'),
        ROW: S(['[reference]'], 'Row number of a reference'),
        ROWS: S(['range'], 'Number of rows in a range'),
        SEQUENCE: S(['rows', '[columns]', '[start]', '[step]'], 'A list or grid of numbers (spills)'),
        SEARCH: S(['find_text', 'within_text', '[start_num]'], 'Position of text (ignores case)'),
        SORT: S(['range', 'sort_column', 'is_ascending', '[sort_column2]', '[is_ascending2]', '…'], 'Sorts rows (spills). Excel style: order 1 / -1', 3),
        SORTBY: S(['range', 'by_range1', '[order1]', '[by_range2]', '[order2]', '…'], 'Sorts rows by another range (spills)', 3),
        SQL: S(['query', '[param1]', '…'], 'Runs a SQL SELECT on tables, named ranges, sheets or ranges (spills). Use ? for params', 1),
        SQRT: S(['value'], 'Square root'),
        SUBSTITUTE: S(['text', 'search_for', 'replace_with', '[occurrence]'], 'Replaces text'),
        SUBTOTAL: S(['function_num', 'range1', '[range2]', '…'], 'Totals that skip filtered-out rows (9 = SUM, 1 = AVERAGE, 2 = COUNT, 3 = COUNTA, 4 = MAX, 5 = MIN)', 2),
        SUM: S(['value1', '[value2]', '…'], 'Adds numbers', 1),
        SUMIF: S(['range', 'criterion', '[sum_range]'], 'Adds cells that match a condition'),
        SUMIFS: S(['sum_range', 'criteria_range1', 'criterion1', '[criteria_range2]', '[criterion2]', '…'], 'Adds with several conditions', 2),
        SUMPRODUCT: S(['array1', '[array2]', '…'], 'Sum of products', 1),
        TEXTJOIN: S(['delimiter', 'ignore_empty', 'text1', '[text2]', '…'], 'Joins text with a delimiter', 1),
        TRIM: S(['text'], 'Removes extra spaces'),
        TRANSPOSE: S(['range'], 'Swaps rows and columns (spills)'),
        UPPER: S(['text'], 'Uppercase'),
        UNIQUE: S(['range', '[by_column]', '[exactly_once]'], 'Distinct rows, first occurrence kept (spills)'),
        VALUE: S(['text'], 'Converts text to a number'),
        VLOOKUP: S(['search_key', 'range', 'index', '[is_sorted]'], 'Looks a value up in the first column'),
        XLOOKUP: S(['search_key', 'lookup_range', 'result_range', '[missing_value]'], 'Looks a value up in any column'),
        TODAY: S([], "Today's date"),
        NOW: S([], 'Current date and time'),
        DATE: S(['year', 'month', 'day'], 'Builds a date'),
        DATEVALUE: S(['date_text'], 'Converts text like 2026-11-01 to a date'),
        YEAR: S(['date'], 'Year of a date'),
        MONTH: S(['date'], 'Month of a date (1-12)'),
        DAY: S(['date'], 'Day of the month'),
        HOUR: S(['time'], 'Hour of a time'),
        MINUTE: S(['time'], 'Minute of a time'),
        SECOND: S(['time'], 'Second of a time'),
        WEEKDAY: S(['date', '[type]'], 'Day of the week (1 = Sunday; type 2: 1 = Monday)'),
        EDATE: S(['start_date', 'months'], 'Same day, some months later'),
        EOMONTH: S(['start_date', 'months'], 'Last day of a month'),
        DAYS: S(['end_date', 'start_date'], 'Days between two dates'),
        DATEDIF: S(['start_date', 'end_date', 'unit'], 'Years ("Y"), months ("M") or days ("D") between dates'),
        NETWORKDAYS: S(['start_date', 'end_date', '[holidays]'], 'Working days between two dates'),
        TEXT: S(['value', 'format'], 'Formats a number or date, e.g. "dd/mm/yyyy" or "#,##0.00"')
    };

    const NAMES = Object.keys(SIGNATURES).sort();
    const OPERATORS_BEFORE_ARG = '=(,;+-*/^&<>';

    /** Which argument is active, taking repeating groups (SUMIFS pairs, SUM tail...) into account. */
    function activeArg(sig, argIndex) {
        const n = sig.args.length;
        if (!sig.rep) return Math.min(argIndex, n - 1);
        const fixed = n - sig.rep - (sig.args[n - 1] === '…' ? 1 : 0);
        if (argIndex < fixed) return argIndex;
        return fixed + ((argIndex - fixed) % sig.rep);
    }

    /**
     * Look at text[0..caret): are we in a string, inside which call/argument, and what name is being typed.
     * Never throws - formulas are usually incomplete while they are being typed.
     */
    function analyze(text, caret) {
        if (caret == null) caret = text.length;
        const res = { isFormula: text.startsWith('='), inString: false, stack: [], token: null, canPoint: false, prevChar: '' };
        if (!res.isFormula) return res;
        let i = 0, inStr = false, inQuote = false;
        while (i < caret) {
            const ch = text[i];
            if (inStr) {
                if (ch === '"') { if (text[i + 1] === '"' && i + 1 < caret) i++; else inStr = false; }
            } else if (inQuote) {
                if (ch === "'") inQuote = false;
            } else if (ch === '"') inStr = true;
            else if (ch === "'") inQuote = true;
            else if (ch === '(') {
                const m = /[A-Za-z_][A-Za-z0-9_.]*$/.exec(text.slice(0, i));
                res.stack.push({ name: m ? m[0].toUpperCase() : '', argIndex: 0 });
            } else if (ch === ')') res.stack.pop();
            else if ((ch === ',' || ch === ';') && res.stack.length) res.stack[res.stack.length - 1].argIndex++;
            i++;
        }
        res.inString = inStr || inQuote;
        if (res.inString) return res;

        const before = text.slice(0, caret);
        const m = /[A-Za-z_][A-Za-z0-9_.]*$/.exec(before);
        let start = caret;
        if (m) {
            start = caret - m[0].length;
            const prevCh = start > 0 ? text[start - 1] : '';
            const looksLikeRef = /^[A-Za-z]{1,3}\d+$/.test(m[0]);
            if (!/[A-Za-z0-9_.$!']/.test(prevCh) && !looksLikeRef) res.token = { start, end: caret, text: m[0] };
        }
        const head = text.slice(0, start).replace(/\s+$/, '');
        res.prevChar = head.slice(-1);
        if (res.token && !OPERATORS_BEFORE_ARG.includes(res.prevChar)) res.token = null;
        // a reference may be pointed at when the caret sits where an operand is expected
        res.canPoint = !m && OPERATORS_BEFORE_ARG.includes(res.prevChar);
        return res;
    }

    // most-used first, so "su" offers SUM before SUBSTITUTE
    const POPULAR = ['SUM', 'IF', 'COUNTIF', 'SUMIF', 'AVERAGE', 'VLOOKUP', 'XLOOKUP', 'COUNT', 'MAX', 'MIN', 'IFERROR', 'ROUND',
        'INDEX', 'MATCH', 'AND', 'OR', 'SUMIFS', 'COUNTIFS', 'SUMPRODUCT', 'COUNTA', 'LEN', 'TRIM', 'LEFT', 'RIGHT', 'CONCAT', 'TEXTJOIN', 'TODAY', 'DATE', 'TEXT'];
    const rank = (n) => { const i = POPULAR.indexOf(n); return i === -1 ? POPULAR.length : i; };

    function suggest(prefix, limit = 8) {
        const p = String(prefix || '').toUpperCase();
        if (!p) return [];
        return NAMES.filter(n => n.startsWith(p))
            .sort((a, b) => (a === p ? -1 : b === p ? 1 : 0) || rank(a) - rank(b) || (a < b ? -1 : 1))
            .slice(0, limit);
    }

    function signature(name) {
        const sig = SIGNATURES[name];
        return sig ? { name, args: sig.args, desc: sig.desc, rep: sig.rep } : null;
    }

    /** Reference text for a rectangle, e.g. B2 or B2:C5. */
    function refText(r1, c1, r2, c2) {
        const a = F.indexToCol(Math.min(c1, c2)) + (Math.min(r1, r2) + 1);
        if (r1 === r2 && c1 === c2) return a;
        return a + ':' + F.indexToCol(Math.max(c1, c2)) + (Math.max(r1, r2) + 1);
    }

    /** Find cell/range references in (possibly incomplete) formula text, skipping strings and other-sheet refs. */
    function scanRefs(text) {
        const out = [];
        if (!text || text[0] !== '=') return out;
        const re = /(^|[^A-Za-z0-9_.!$'])(\$?[A-Za-z]{1,3}\$?\d+)(?::(\$?[A-Za-z]{1,3}\$?\d+))?(?![A-Za-z0-9_(])/g;
        // blank out string literals so refs inside them are ignored
        const clean = text.replace(/"(?:[^"]|"")*"?/g, (s) => ' '.repeat(s.length));
        let m;
        while ((m = re.exec(clean))) {
            const a = parseRef(m[2]);
            const b = m[3] ? parseRef(m[3]) : a;
            if (!a || !b) continue;
            out.push({ r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) });
        }
        return out;
    }

    function parseRef(s) {
        const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(s);
        if (!m) return null;
        const row = parseInt(m[2], 10) - 1;
        return row < 0 ? null : { row, col: F.colToIndex(m[1].toUpperCase()) };
    }

    /** "=SUM(A1:A3" -> "=SUM(A1:A3)" (strings are respected). */
    function autoClose(text) {
        if (!text || text[0] !== '=') return text;
        let depth = 0, inStr = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (inStr) { if (ch === '"') { if (text[i + 1] === '"') i++; else inStr = false; } }
            else if (ch === '"') inStr = true;
            else if (ch === '(') depth++;
            else if (ch === ')' && depth > 0) depth--;
        }
        if (inStr) return text;           // unterminated string: leave it, the parser will report it
        return text + ')'.repeat(depth);
    }

    const api = { SIGNATURES, NAMES, analyze, suggest, signature, activeArg, refText, scanRefs, autoClose };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else { const KS = (root.KS = root.KS || {}); KS.hints = api; }
})(typeof window !== 'undefined' ? window : globalThis);
