import { Fragment } from 'react';

function renderInline(text, keyPrefix) {
  if (!text) return null;
  const parts = String(text).split(/(<br\s*\/?>|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/gi);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (/^<br\s*\/?>$/i.test(part)) {
      return <br key={key} />;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          style={{
            padding: '1px 5px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--color-bg-surface)',
            border: '1px solid var(--color-border)',
            fontSize: '0.9em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line) {
  const trimmed = line.trim();
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

export default function MarkdownContent({ content = '' }) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`hr-${i}`}
          style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '8px 0' }}
        />
      );
      i += 1;
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const fontSize = level <= 2 ? 'var(--text-base)' : 'var(--text-sm)';
      blocks.push(
        <div
          key={`h-${i}`}
          style={{
            fontSize,
            fontWeight: 'var(--font-bold)',
            color: 'var(--color-text-primary)',
            marginTop: blocks.length > 0 ? 6 : 0,
            marginBottom: 2,
          }}
        >
          {renderInline(headingMatch[2], `h-${i}`)}
        </div>
      );
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="cf-table-wrapper" style={{ margin: '4px 0' }}>
          <table className="cf-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={`th-${hIdx}`}>{renderInline(h, `th-${i}-${hIdx}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`}>
                  {headers.map((_, cIdx) => (
                    <td key={`td-${cIdx}`}>{renderInline(row[cIdx] ?? '', `td-${i}-${rIdx}-${cIdx}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${i}`}
          style={{
            margin: '2px 0',
            paddingLeft: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          {items.map((item, idx) => (
            <li key={`li-${idx}`}>{renderInline(item, `ul-${i}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          style={{
            margin: '2px 0',
            paddingLeft: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          {items.map((item, idx) => (
            <li key={`oli-${idx}`}>{renderInline(item, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (gather contiguous normal lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|(-{3,}|\*{3,})$)/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} style={{ margin: 0 }}>
        {paraLines.map((pLine, pIdx) => (
          <Fragment key={`pl-${pIdx}`}>
            {pIdx > 0 && <br />}
            {renderInline(pLine, `p-${i}-${pIdx}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-2)',
        fontSize: 'var(--text-sm)',
        lineHeight: 1.6,
        color: 'var(--color-text-primary)',
      }}
    >
      {blocks}
    </div>
  );
}
