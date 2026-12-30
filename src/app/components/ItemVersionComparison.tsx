import { useState, type ReactNode } from 'react';
import {
  collapseUnchanged,
  countChangedLines,
  diffRawJson,
  diffText,
  type ChangedValue,
  type ContentItemComparison,
  type DiffSection,
  type NumberedLine,
  type SideBySideRow,
  type TextFragment,
  type TextLine,
  type ValueChange,
  type ValuePath,
  type VersionPair,
} from '../item-version-comparison';
import type { ItemFieldPresentation } from '../content-item-presentation';
import type { SavedVersionOption } from '../item-version-preview';
import { cn } from '../lib/utils';
import { CopyFieldValue, FieldName, ShownFieldValue } from './ItemField';

type Side = 'before' | 'after';

// Unchanged rows kept around each change before the rest collapse.
const FIELD_TEXT_CONTEXT = 2;
const SIDE_BY_SIDE_CONTEXT = 3;

const SIDE_STYLE: Readonly<
  Record<
    Side,
    {
      readonly mark: string;
      readonly border: string;
      readonly line: string;
      readonly text: string;
      readonly marker: string;
    }
  >
> = {
  before: {
    mark: 'bg-destructive/35',
    border: 'border-destructive/60',
    line: 'bg-destructive/10',
    text: 'text-destructive',
    marker: '−',
  },
  after: {
    mark: 'bg-primary/30',
    border: 'border-primary/70',
    line: 'bg-primary/10',
    text: 'text-primary',
    marker: '+',
  },
};

/** Shows or hides a run of unchanged lines. Stays above them, so it keeps focus and the place. */
function UnchangedLinesToggle({
  count,
  expanded,
  onToggle,
  className,
}: {
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly className: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      className={cn(
        'text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30',
        className,
      )}
      onClick={onToggle}
    >
      {`⋯ ${expanded ? 'Hide' : 'Show'} ${count} unchanged ${count === 1 ? 'line' : 'lines'}`}
    </button>
  );
}

function Fragments({
  fragments,
  side,
}: {
  readonly fragments: readonly TextFragment[];
  readonly side: Side;
}) {
  return fragments.map((fragment, index) =>
    fragment.highlighted ? (
      <mark key={index} className={`rounded-sm text-inherit ${SIDE_STYLE[side].mark}`}>
        {fragment.text}
      </mark>
    ) : (
      fragment.text
    ),
  );
}

/** Renders the rows, with a toggle above each run of unchanged ones that starts hidden. */
function CollapsibleRows<Row>({
  sections,
  renderRow,
  renderToggle,
}: {
  readonly sections: readonly DiffSection<Row>[];
  readonly renderRow: (row: Row, key: string) => ReactNode;
  readonly renderToggle: (
    toggle: { readonly count: number; readonly expanded: boolean; readonly onToggle: () => void },
    key: string,
  ) => ReactNode;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  return sections.flatMap((section, sectionIndex) => {
    const rows = () =>
      section.rows.map((row, rowIndex) => renderRow(row, `${sectionIndex}-${rowIndex}`));
    if (!section.hidden) return rows();
    const isExpanded = expanded.has(sectionIndex);
    const toggle = renderToggle(
      {
        count: section.rows.length,
        expanded: isExpanded,
        onToggle: () =>
          setExpanded(
            isExpanded
              ? new Set([...expanded].filter((index) => index !== sectionIndex))
              : new Set([...expanded, sectionIndex]),
          ),
      },
      `gap-${sectionIndex}`,
    );
    return isExpanded ? [toggle, ...rows()] : toggle;
  });
}

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'string') return 'text';
  return typeof value;
}

function Literal({ children }: { readonly children: ReactNode }) {
  return (
    <span className="align-top font-mono text-[11px] text-muted-foreground italic">{children}</span>
  );
}

function ValueContent({ value }: { readonly value: unknown }) {
  if (value === null) return <Literal>null</Literal>;
  if (value === '') return <Literal>empty text</Literal>;
  if (typeof value === 'string') return <span className="whitespace-pre-wrap">{value}</span>;
  if (typeof value === 'object') {
    return (
      <pre className="m-0 font-mono text-[11px] leading-5 whitespace-pre-wrap text-code-content">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  }
  return <span className="align-top font-mono text-[11px]">{JSON.stringify(value)}</span>;
}

function ValueText({
  value,
  typeChanged,
  shown,
}: {
  readonly value: unknown;
  readonly typeChanged: boolean;
  readonly shown: string | undefined;
}) {
  return (
    <>
      {shown === undefined ? (
        <ValueContent value={value} />
      ) : (
        <ShownFieldValue shown={shown} stored={value} />
      )}
      {typeChanged ? (
        <span className="ml-2 rounded border border-border px-1 align-top text-[10px] leading-4 text-muted-foreground">
          {jsonType(value)}
        </span>
      ) : null}
    </>
  );
}

function VersionRow({
  side,
  version,
  children,
}: {
  readonly side: Side | undefined;
  readonly version: number | undefined;
  readonly children: ReactNode;
}) {
  const border = side ? SIDE_STYLE[side].border : 'border-transparent text-muted-foreground';
  return (
    <div className={`grid grid-cols-[40px_minmax(0,1fr)] gap-x-2 border-l-2 py-0.5 pl-2 ${border}`}>
      <span className="font-mono text-[11px] text-muted-foreground">
        {version === undefined ? '' : `v${version}`}
      </span>
      <div className="min-w-0 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

function lineSide(line: TextLine): Side | undefined {
  if (line.kind === 'removed') return 'before';
  if (line.kind === 'added') return 'after';
  return undefined;
}

function TextDiff({
  before,
  after,
  pair,
}: {
  readonly before: string;
  readonly after: string;
  readonly pair: VersionPair;
}) {
  const sections = collapseUnchanged(
    diffText(before, after),
    (line) => line.kind !== 'unchanged',
    FIELD_TEXT_CONTEXT,
  );
  return (
    <div className="space-y-px">
      <CollapsibleRows
        sections={sections}
        renderRow={(line, key) => {
          const side = lineSide(line);
          return (
            <VersionRow
              key={key}
              side={side}
              version={side === undefined ? undefined : pair[side].number}
            >
              <span className="whitespace-pre-wrap">
                <Fragments fragments={line.fragments} side={side ?? 'after'} />
              </span>
            </VersionRow>
          );
        }}
        renderToggle={(toggle, key) => (
          <UnchangedLinesToggle
            key={key}
            {...toggle}
            className="rounded-sm py-0.5 pr-2 pl-[52px] text-[11px]"
          />
        )}
      />
    </div>
  );
}

function ChangeValues({
  change,
  pair,
  shownText,
}: {
  readonly change: ValueChange;
  readonly pair: VersionPair;
  /** The text the table shows for a whole field value, when it differs from the stored one. */
  readonly shownText: ((value: unknown) => string | undefined) | undefined;
}) {
  if (change.kind === 'added') {
    return (
      <VersionRow side="after" version={pair.after.number}>
        <ValueText value={change.after} typeChanged={false} shown={shownText?.(change.after)} />
      </VersionRow>
    );
  }
  if (change.kind === 'removed') {
    return (
      <VersionRow side="before" version={pair.before.number}>
        <ValueText value={change.before} typeChanged={false} shown={shownText?.(change.before)} />
      </VersionRow>
    );
  }
  const shown = { before: shownText?.(change.before), after: shownText?.(change.after) };
  // Empty text is shown as a literal, so only non-empty text is diffed.
  if (
    shown.before === undefined &&
    shown.after === undefined &&
    typeof change.before === 'string' &&
    typeof change.after === 'string' &&
    change.before &&
    change.after
  ) {
    return <TextDiff before={change.before} after={change.after} pair={pair} />;
  }
  const typeChanged = jsonType(change.before) !== jsonType(change.after);
  return (
    <div className="space-y-px">
      <VersionRow side="before" version={pair.before.number}>
        <ValueText value={change.before} typeChanged={typeChanged} shown={shown.before} />
      </VersionRow>
      <VersionRow side="after" version={pair.after.number}>
        <ValueText value={change.after} typeChanged={typeChanged} shown={shown.after} />
      </VersionRow>
    </div>
  );
}

// Additions and removals are tagged; a change is the default reading.
function KindTag({ kind }: { readonly kind: ValueChange['kind'] }) {
  if (kind === 'changed') return null;
  return (
    <span
      className={`ml-2 text-[10px] font-semibold tracking-wide uppercase ${SIDE_STYLE[kind === 'added' ? 'after' : 'before'].text}`}
    >
      {kind === 'added' ? 'Added' : 'Removed'}
    </span>
  );
}

// JavaScript-style path. Keys that are not plain identifiers are quoted, so `a["b.c"]` and
// `a.b.c` stay distinct.
function formatPath(name: string, path: ValuePath): string {
  return path.reduce<string>((formatted, segment) => {
    if (typeof segment === 'number') return `${formatted}[${segment}]`;
    if (/^[A-Za-z_$][\w$]*$/.test(segment)) return `${formatted}.${segment}`;
    return `${formatted}[${JSON.stringify(segment)}]`;
  }, name);
}

function ChangedValueRow({
  value,
  pair,
  fields,
}: {
  readonly value: ChangedValue;
  readonly pair: VersionPair;
  readonly fields: ItemFieldPresentation | undefined;
}) {
  const [first] = value.changes;
  const wholeValue = value.changes.length === 1 && first?.path.length === 0 ? first : undefined;
  return (
    <div className="group relative grid grid-cols-[150px_minmax(0,1fr)] gap-4 px-3 py-3">
      <dt className="min-w-0 text-xs leading-5 [overflow-wrap:anywhere]">
        <FieldName name={value.name} label={fields?.label(value.name)} />
        {wholeValue ? <KindTag kind={wholeValue.kind} /> : null}
      </dt>
      <dd className="m-0 min-w-0 text-xs leading-5 text-foreground">
        <div className="space-y-3">
          {value.changes.map((change) => {
            return (
              <div key={JSON.stringify(change.path)}>
                {wholeValue ? null : (
                  <div className="mb-1 font-mono text-[11px] text-muted-foreground">
                    {formatPath(value.name, change.path)}
                    <KindTag kind={change.kind} />
                  </div>
                )}
                <ChangeValues
                  change={change}
                  pair={pair}
                  shownText={wholeValue && fields && ((stored) => fields.text(value.name, stored))}
                />
              </div>
            );
          })}
        </div>
        {/* On the row's upper edge, over the divider rather than the values. */}
        <div className="pointer-events-none absolute -top-3 right-3 flex rounded-md border border-border bg-popover opacity-0 shadow-md transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
          {(['before', 'after'] as const).map((side) => {
            const values = pair[side].item[fields ? 'fields' : 'metadata'];
            const stored = values[value.name];
            return value.name in values ? (
              <CopyFieldValue
                key={side}
                copyName={fields?.copyName(value.name, stored) ?? value.name}
                value={stored}
                version={pair[side].number}
              />
            ) : null;
          })}
        </div>
      </dd>
    </div>
  );
}

function ChangedValuesGroup({
  title,
  emptyMessage,
  values,
  pair,
  fields,
}: {
  readonly title: string;
  readonly emptyMessage: string;
  readonly values: readonly ChangedValue[];
  readonly pair: VersionPair;
  readonly fields?: ItemFieldPresentation;
}) {
  return (
    <section className="mt-3 first:mt-0" aria-label={title}>
      <h3 className="mb-2 flex items-baseline gap-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">
        {title}
        {values.length > 0 ? (
          <span className="font-normal tracking-normal normal-case">{values.length} changed</span>
        ) : null}
      </h3>
      {values.length === 0 ? (
        <p className="border-y border-border px-3 py-3 text-xs text-muted-foreground">
          {emptyMessage}
        </p>
      ) : (
        <dl className="m-0 divide-y divide-border border-y border-border">
          {values.map((value) => (
            <ChangedValueRow key={value.name} value={value} pair={pair} fields={fields} />
          ))}
        </dl>
      )}
    </section>
  );
}

/** Differing content fields and technical metadata, grouped like the Fields preview. */
export function FieldsComparison({
  comparison,
  pair,
  fields,
}: {
  readonly comparison: ContentItemComparison;
  readonly pair: VersionPair;
  readonly fields: ItemFieldPresentation;
}) {
  return (
    <div className="mt-3 space-y-6">
      <ChangedValuesGroup
        title="Content fields"
        emptyMessage="No content field differences between these versions."
        values={fields.inOrder(comparison.fields, ({ name }) => name)}
        pair={pair}
        fields={fields}
      />
      <ChangedValuesGroup
        title="Technical metadata"
        emptyMessage="No other technical metadata differences."
        values={comparison.metadata}
        pair={pair}
      />
    </div>
  );
}

function RawJsonCells({
  line,
  side,
  changed,
}: {
  readonly line: NumberedLine | undefined;
  readonly side: Side;
  readonly changed: boolean;
}) {
  const marked = changed && line !== undefined;
  const tone = marked ? SIDE_STYLE[side].line : '';
  return (
    <>
      <td
        className={`border-r border-border pr-2 text-right align-top text-muted-foreground/70 select-none ${tone}`}
      >
        {line?.number}
      </td>
      <td className={`text-center align-top text-muted-foreground select-none ${tone}`}>
        {marked ? SIDE_STYLE[side].marker : ''}
      </td>
      <td
        className={`pr-3 align-top whitespace-pre-wrap text-code-content [overflow-wrap:anywhere] ${tone} ${side === 'before' ? 'border-r border-border' : ''}`}
      >
        {line ? <Fragments fragments={line.fragments} side={side} /> : null}
      </td>
    </>
  );
}

/** Side-by-side code diff of the complete raw data of two versions. */
export function RawJsonComparison({ pair }: { readonly pair: VersionPair }) {
  return (
    <SideBySideComparison
      label="Raw JSON comparison"
      rows={diffRawJson(pair.before.item.raw, pair.after.item.raw)}
      pair={pair}
      identicalMessage="The raw data of these versions is identical apart from property order and formatting."
    />
  );
}

/** Side-by-side diff rows of two versions, with unchanged runs collapsed. */
export function SideBySideComparison({
  label,
  rows,
  pair,
  identicalMessage,
}: {
  readonly label: string;
  readonly rows: readonly SideBySideRow[];
  readonly pair: VersionPair<SavedVersionOption>;
  readonly identicalMessage: string;
}) {
  const { removed, added } = countChangedLines(rows);
  const sections = collapseUnchanged(rows, (row) => row.changed, SIDE_BY_SIDE_CONTEXT);

  // Clipping, unlike scrolling, keeps the header sticky within the comparison pane.
  return (
    <div className="mt-3 overflow-clip rounded-lg border border-border bg-background">
      <table
        className="w-full table-fixed border-collapse font-mono text-[11px] leading-5"
        aria-label={label}
      >
        <colgroup>
          <col className="w-[38px]" />
          <col className="w-[22px]" />
          <col />
          <col className="w-[38px]" />
          <col className="w-[22px]" />
          <col />
        </colgroup>
        {/* Sticky cells leave collapsed borders behind, so their dividers are inset shadows. The
            negative offset cancels the padding of the scrolling comparison pane of a history dialog. */}
        <thead className="font-sans text-xs">
          <tr>
            <th
              colSpan={3}
              className="sticky -top-2 z-10 bg-surface-header px-3 py-2 text-left font-semibold shadow-[inset_-1px_-1px_0_var(--color-border)]"
            >
              <span className="flex justify-between">
                Before · version {pair.before.number}
                <span className={`font-mono font-normal ${SIDE_STYLE.before.text}`}>
                  {SIDE_STYLE.before.marker}
                  {removed}
                </span>
              </span>
            </th>
            <th
              colSpan={3}
              className="sticky -top-2 z-10 bg-surface-header px-3 py-2 text-left font-semibold shadow-[inset_0_-1px_0_var(--color-border)]"
            >
              <span className="flex justify-between">
                After · version {pair.after.number}
                <span className={`font-mono font-normal ${SIDE_STYLE.after.text}`}>
                  {SIDE_STYLE.after.marker}
                  {added}
                </span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {added + removed === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-4 font-sans text-xs text-muted-foreground">
                {identicalMessage}
              </td>
            </tr>
          ) : (
            <CollapsibleRows<SideBySideRow>
              sections={sections}
              renderRow={(row, key) => (
                <tr key={key} className="border-b border-divider-subtle last:border-b-0">
                  <RawJsonCells line={row.before} side="before" changed={row.changed} />
                  <RawJsonCells line={row.after} side="after" changed={row.changed} />
                </tr>
              )}
              renderToggle={(toggle, key) => (
                <tr key={key} className="border-b border-divider-subtle">
                  <td colSpan={6} className="bg-surface-header/60 p-0">
                    <UnchangedLinesToggle
                      {...toggle}
                      className="w-full px-3 py-1 text-left focus-visible:ring-inset"
                    />
                  </td>
                </tr>
              )}
            />
          )}
        </tbody>
      </table>
    </div>
  );
}
