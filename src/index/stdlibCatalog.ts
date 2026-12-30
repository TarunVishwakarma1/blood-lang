export interface MethodDoc {
  name: string;
  sig: string;
  snippet?: string;
  doc: string;
  kind?: 'method' | 'fn' | 'type' | 'variant';
  isMut?: boolean;
  fails?: string;
  needs?: string;
}

/**
 * Curated everyday Blood prelude & core-type methods from `blood guide std` (0.0.28).
 * Ensures instant zero-latency completions while `blood map --sig --json 'std.*'` loads.
 */
export const TYPE_METHODS: Record<string, MethodDoc[]> = {
  str: [
    { name: 'len', sig: 'len(self) -> u64', doc: 'Byte length of the string.' },
    { name: 'is_empty', sig: 'is_empty(self) -> bool', doc: 'True if the string has 0 bytes.' },
    { name: 'byte', sig: 'byte(self, i: u64) -> u8', snippet: 'byte(${1:i})', doc: 'Byte at index `i`.' },
    { name: 'starts_with', sig: 'starts_with(self, prefix: str) -> bool', snippet: 'starts_with(${1:prefix})', doc: 'True if string starts with `prefix`.' },
    { name: 'ends_with', sig: 'ends_with(self, suffix: str) -> bool', snippet: 'ends_with(${1:suffix})', doc: 'True if string ends with `suffix`.' },
    { name: 'contains', sig: 'contains(self, needle: str) -> bool', snippet: 'contains(${1:needle})', doc: 'True if string contains `needle`.' },
    { name: 'find', sig: 'find(self, needle: str) -> u64 fails { NotFound }', snippet: 'find(${1:needle})', doc: 'Byte offset of first match.', fails: 'NotFound' },
    { name: 'find_from', sig: 'find_from(self, needle: str, from: u64) -> u64 fails { NotFound }', snippet: 'find_from(${1:needle}, ${2:from})', doc: 'Byte offset of first match at or after `from`.', fails: 'NotFound' },
    { name: 'push', sig: 'mut push(mut self, other: str)', snippet: 'push(${1:other})', doc: 'Appends `other` in place (Blood uses `.push()`, not `+`).', isMut: true },
    { name: 'trim', sig: 'trim(self) -> str', doc: 'Removes leading and trailing ASCII/Unicode whitespace.' },
    { name: 'split', sig: 'split(self, sep: str) -> Vec<str>', snippet: 'split(${1:sep})', doc: 'Splits string by `sep`.' },
    { name: 'lines', sig: 'lines(self) -> Vec<str>', doc: 'Splits string into lines.' },
    { name: 'replace', sig: 'replace(self, from: str, to: str) -> str', snippet: 'replace(${1:from}, ${2:to})', doc: 'Replaces all occurrences of `from` with `to`.' },
    { name: 'chars', sig: 'chars(self) -> std.text.Chars', doc: 'Iterator over Unicode scalar values (`Char`).' },
    { name: 'is_char_boundary', sig: 'is_char_boundary(self, i: u64) -> bool', snippet: 'is_char_boundary(${1:i})', doc: 'True if byte index `i` is on a UTF-8 boundary.' },
    { name: 'floor_char_boundary', sig: 'floor_char_boundary(self, i: u64) -> u64', snippet: 'floor_char_boundary(${1:i})', doc: 'Largest UTF-8 boundary <= `i`.' },
    { name: 'clone', sig: 'clone(self) -> str', doc: 'Clones the string.' },
  ],
  Vec: [
    { name: 'len', sig: 'len(self) -> u64', doc: 'Number of elements.' },
    { name: 'is_empty', sig: 'is_empty(self) -> bool', doc: 'True if empty.' },
    { name: 'contains', sig: 'contains(self, value: T) -> bool', snippet: 'contains(${1:value})', doc: 'True if vector contains `value`.' },
    { name: 'push', sig: 'mut push(mut self, move x: T)', snippet: 'push(${1:x})', doc: 'Appends an element.', isMut: true },
    { name: 'pop', sig: 'mut pop(mut self) -> T fails { NotFound }', doc: 'Removes and returns the last element.', isMut: true, fails: 'NotFound' },
    { name: 'clear', sig: 'mut clear(mut self)', doc: 'Removes all elements.', isMut: true },
    { name: 'sort', sig: 'mut sort(mut self)', doc: 'Sorts elements in ascending order.', isMut: true },
    { name: 'sort_by', sig: 'mut sort_by(mut self, cmp: (T, T) -> Ordering fails E) fails E', snippet: 'sort_by { ${1:a}, ${2:b} => ${3:a.cmp(b)} }', doc: 'Sorts elements using comparator closure.', isMut: true },
    { name: 'get', sig: 'get(self, i: u64) -> T fails { NotFound }', snippet: 'get(${1:i})', doc: 'Returns element at `i` or fails `NotFound`.', fails: 'NotFound' },
    { name: 'get_view', sig: 'get_view(self, i: u64) -> Option<view T>', snippet: 'get_view(${1:i})', doc: 'Borrows element at `i` as `Option<view T>`.' },
    { name: 'get_cloned', sig: 'get_cloned(self, i: u64) -> Option<T>', snippet: 'get_cloned(${1:i})', doc: 'Clones element at `i`.' },
    { name: 'slice', sig: 'slice(self, from: u64, to: u64) -> Vec<T>', snippet: 'slice(${1:from}, ${2:to})', doc: 'Copies range `[from..to]` into a new `Vec`.' },
    { name: 'view_of', sig: 'view_of(self) -> [T]', doc: 'Returns a slice view `[T]`.' },
    { name: 'clone', sig: 'clone(self) -> Vec<T>', doc: 'Clones the vector.' },
  ],
  Map: [
    { name: 'len', sig: 'len(self) -> u64', doc: 'Number of entries.' },
    { name: 'contains', sig: 'contains(self, key: K) -> bool', snippet: 'contains(${1:key})', doc: 'True if `key` is present.' },
    { name: 'insert', sig: 'mut insert(mut self, move k: K, move v: V)', snippet: 'insert(${1:k}, ${2:v})', doc: 'Inserts or overwrites entry.', isMut: true },
    { name: 'remove', sig: 'mut remove(mut self, key: K) -> Option<V>', snippet: 'remove(${1:key})', doc: 'Removes key (swap-remove; may reorder).', isMut: true },
    { name: 'shift_remove', sig: 'mut shift_remove(mut self, key: K) -> Option<V>', snippet: 'shift_remove(${1:key})', doc: 'Removes key while preserving insertion order.', isMut: true },
    { name: 'get', sig: 'get(self, key: K) -> V fails { NotFound }', snippet: 'get(${1:key})', doc: 'Gets value for `key` or fails `NotFound`.', fails: 'NotFound' },
    { name: 'lookup', sig: 'lookup(self, key: K) -> Option<V>', snippet: 'lookup(${1:key})', doc: 'Looks up value for `key` as `Option<V>`.' },
    { name: 'get_view', sig: 'get_view(self, key: K) -> Option<view V>', snippet: 'get_view(${1:key})', doc: 'Borrows value for `key` as `Option<view V>`.' },
    { name: 'keys_view', sig: 'keys_view(self) -> [K]', doc: 'Returns a slice view of all keys.' },
    { name: 'entries', sig: 'entries(self) -> Vec<(K, V)>', doc: 'Clones all entries into a `Vec`.' },
    { name: 'for_each', sig: 'for_each(self, f: (K, V) -> () fails E) fails E', snippet: 'for_each { ${1:k}, ${2:v} => ${3} }', doc: 'Calls `f` for each entry.' },
    { name: 'clone', sig: 'clone(self) -> Map<K, V>', doc: 'Clones the map.' },
  ],
  Set: [
    { name: 'len', sig: 'len(self) -> u64', doc: 'Number of items.' },
    { name: 'contains', sig: 'contains(self, x: T) -> bool', snippet: 'contains(${1:x})', doc: 'True if set contains `x`.' },
    { name: 'insert', sig: 'mut insert(mut self, move x: T) -> bool', snippet: 'insert(${1:x})', doc: 'Inserts `x`; returns true if newly inserted.', isMut: true },
    { name: 'remove', sig: 'mut remove(mut self, x: T) -> bool', snippet: 'remove(${1:x})', doc: 'Removes `x`; returns true if it was present.', isMut: true },
    { name: 'items_view', sig: 'items_view(self) -> [T]', doc: 'Returns a slice view of all items.' },
    { name: 'clone', sig: 'clone(self) -> Set<T>', doc: 'Clones the set.' },
  ],
  Bytes: [
    { name: 'len', sig: 'len(self) -> u64', doc: 'Byte length.' },
    { name: 'is_empty', sig: 'is_empty(self) -> bool', doc: 'True if empty.' },
    { name: 'view_of', sig: 'view_of(self) -> [u8]', doc: 'Returns a slice view `[u8]`.' },
    { name: 'push_byte', sig: 'mut push_byte(mut self, b: u8)', snippet: 'push_byte(${1:b})', doc: 'Appends one byte.', isMut: true },
    { name: 'push_str', sig: 'mut push_str(mut self, s: str)', snippet: 'push_str(${1:s})', doc: 'Appends UTF-8 bytes of `s`.', isMut: true },
    { name: 'push_bytes', sig: 'mut push_bytes(mut self, bs: [u8])', snippet: 'push_bytes(${1:bs})', doc: 'Appends byte slice.', isMut: true },
    { name: 'push_u64', sig: 'mut push_u64(mut self, n: u64)', snippet: 'push_u64(${1:n})', doc: 'Appends decimal text for `n`.', isMut: true },
    { name: 'push_i64', sig: 'mut push_i64(mut self, n: i64)', snippet: 'push_i64(${1:n})', doc: 'Appends decimal text for `n`.', isMut: true },
    { name: 'clear', sig: 'mut clear(mut self)', doc: 'Clears buffer.', isMut: true },
    { name: 'slice_mut', sig: 'mut slice_mut(mut self, from: u64, to: u64) -> [u8]', snippet: 'slice_mut(${1:from}, ${2:to})', doc: 'Mutable byte slice `[from..to]`.', isMut: true },
    { name: 'to_str', sig: 'to_str(self) -> str fails { Malformed }', doc: 'Decodes buffer as UTF-8 `str`.', fails: 'Malformed' },
  ],
  Option: [
    { name: 'is_some', sig: 'is_some(self) -> bool', doc: 'True if `.Some(_)`.' },
    { name: 'is_none', sig: 'is_none(self) -> bool', doc: 'True if `.None`.' },
    { name: 'unwrap_or', sig: 'unwrap_or(move self, move fallback: T) -> T', snippet: 'unwrap_or(${1:fallback})', doc: 'Returns inner value or `fallback`.' },
    { name: 'map', sig: 'map(move self, f: (move T) -> U fails E) -> Option<U> fails E', snippet: 'map { ${1:v} => ${2:v} }', doc: 'Transforms the inner value if present.' },
    { name: 'clone', sig: 'clone(self) -> Option<T>', doc: 'Clones the option.' },
  ],
  Result: [
    { name: 'is_ok', sig: 'is_ok(self) -> bool', doc: 'True if `.Ok(_)`.' },
    { name: 'is_err', sig: 'is_err(self) -> bool', doc: 'True if `.Err(_)`.' },
    { name: 'ok', sig: 'ok(move self) -> Option<T>', doc: 'Converts `.Ok(v)` to `.Some(v)`.' },
    { name: 'err', sig: 'err(move self) -> Option<E>', doc: 'Converts `.Err(e)` to `.Some(e)`.' },
    { name: 'clone', sig: 'clone(self) -> Result<T, E>', doc: 'Clones the result.' },
  ],
};

export const NUMERIC_METHODS: MethodDoc[] = [
  { name: 'to_u64', sig: 'to_u64(self) -> u64', doc: 'Converts to `u64` (Blood has no `as`).' },
  { name: 'to_i64', sig: 'to_i64(self) -> i64', doc: 'Converts to `i64`.' },
  { name: 'to_f64', sig: 'to_f64(self) -> f64', doc: 'Converts to `f64`.' },
  { name: 'to_u8', sig: 'to_u8(self) -> u8', doc: 'Converts to `u8`.' },
  { name: 'cmp', sig: 'cmp(self, other: Self) -> Ordering', snippet: 'cmp(${1:other})', doc: 'Compares two values.' },
];

export const STATIC_TYPE_MEMBERS: Record<string, MethodDoc[]> = {
  Vec: [
    { name: 'new', sig: 'Vec.new<T>() -> Vec<T>', snippet: 'new()', doc: 'Creates an empty `Vec`.', kind: 'fn' },
    { name: 'with_capacity', sig: 'Vec.with_capacity<T>(cap: u64) -> Vec<T>', snippet: 'with_capacity(${1:cap})', doc: 'Pre-allocates capacity.', kind: 'fn' },
    { name: 'filled', sig: 'Vec.filled<T>(n: u64, move val: T) -> Vec<T>', snippet: 'filled(${1:n}, ${2:val})', doc: 'Creates a `Vec` of `n` copies.', kind: 'fn' },
  ],
  Map: [
    { name: 'new', sig: 'Map.new<K, V>() -> Map<K, V>', snippet: 'new()', doc: 'Creates an empty `Map`.', kind: 'fn' },
  ],
  Set: [
    { name: 'new', sig: 'Set.new<T>() -> Set<T>', snippet: 'new()', doc: 'Creates an empty `Set`.', kind: 'fn' },
  ],
  OrderedMap: [
    { name: 'new', sig: 'OrderedMap.new<K, V>() -> OrderedMap<K, V>', snippet: 'new()', doc: 'Creates an empty insertion-ordered map.', kind: 'fn' },
  ],
  Bytes: [
    { name: 'new', sig: 'Bytes.new() -> Bytes', snippet: 'new()', doc: 'Creates an empty byte buffer.', kind: 'fn' },
    { name: 'with_capacity', sig: 'Bytes.with_capacity(cap: u64) -> Bytes', snippet: 'with_capacity(${1:cap})', doc: 'Pre-allocates byte buffer capacity.', kind: 'fn' },
    { name: 'into_vec', sig: 'Bytes.into_vec(move b: Bytes) -> Vec<u8>', snippet: 'into_vec(${1:b})', doc: 'Consumes `Bytes` into `Vec<u8>`.', kind: 'fn' },
  ],
  Option: [
    { name: 'Some', sig: 'Option.Some(value: T) -> Option<T>', snippet: 'Some(${1:value})', doc: 'Present option value.', kind: 'variant' },
    { name: 'None', sig: 'Option.None -> Option<T>', doc: 'Absent option value.', kind: 'variant' },
  ],
  Result: [
    { name: 'Ok', sig: 'Result.Ok(value: T) -> Result<T, E>', snippet: 'Ok(${1:value})', doc: 'Success result variant.', kind: 'variant' },
    { name: 'Err', sig: 'Result.Err(error: E) -> Result<T, E>', snippet: 'Err(${1:error})', doc: 'Error result variant.', kind: 'variant' },
  ],
};

export const PRELUDE_TYPES: string[] = [
  'Vec', 'Option', 'Result', 'Map', 'Set', 'OrderedMap', 'Box',
  'Eq', 'Ord', 'Show', 'Copy', 'Clone', 'Discard', 'Ordering',
  'u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64', 'f32', 'f64', 'bool', 'str',
];

export const ATTRIBUTES: Array<{ name: string; snippet: string; doc: string }> = [
  { name: 'derive', snippet: 'derive(${1:Copy, Eq, Show})', doc: 'Derives standard traits (never derive `Clone`).' },
  { name: 'export', snippet: 'export', doc: 'Exports symbol for FFI / C ABI.' },
  { name: 'budget', snippet: 'budget(${1:...})', doc: 'Declares performance budget.' },
  { name: 'overflow', snippet: 'overflow(${1:trap})', doc: 'Controls integer overflow behavior.' },
  { name: 'prelude', snippet: 'prelude', doc: 'Exposes name without namespace prefix.' },
];

export const COMMON_DOT_VARIANTS: Array<{ name: string; snippet?: string; doc: string }> = [
  { name: 'Some', snippet: 'Some(${1:value})', doc: 'Option.Some variant' },
  { name: 'None', doc: 'Option.None variant' },
  { name: 'Ok', snippet: 'Ok(${1:value})', doc: 'Result.Ok variant' },
  { name: 'Err', snippet: 'Err(${1:error})', doc: 'Result.Err variant' },
  { name: 'NotFound', doc: 'Common IoKind / lookup error variant' },
];
