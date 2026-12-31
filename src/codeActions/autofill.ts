export interface EnumVariantSpec {
  label: string;
  params: string[];
  sig?: string;
}

/**
 * Generates exhaustive Blood match arm lines for enum variants (skipping already-present arms).
 */
export function buildMissingMatchArms(
  variants: EnumVariantSpec[],
  existingSource: string,
  armIndent: string,
): string[] {
  const arms: string[] = [];
  for (const v of variants) {
    if (new RegExp(`\\.${v.label}\\b`).test(existingSource)) continue;

    // Struct-style variant: `Other { code: i32 }`
    if (v.sig && new RegExp(`\\b${v.label}\\s*\\{`).test(v.sig)) {
      const fields = v.params
        .map((p) => p.split(':')[0]?.trim())
        .filter((f): f is string => Boolean(f));
      const pat = fields.length > 0 ? `.${v.label} { ${fields.join(', ')} }` : `.${v.label} { .. }`;
      arms.push(`${armIndent}${pat} => {},`);
      continue;
    }

    // Tuple-style variant: `Code(i32)`
    if (v.params.length > 0) {
      const bindings = v.params.map((_, idx) => `v${idx}`);
      arms.push(`${armIndent}.${v.label}(${bindings.join(', ')}) => {},`);
      continue;
    }

    // Unit variant: `NotFound`
    arms.push(`${armIndent}.${v.label} => {},`);
  }
  return arms;
}

/**
 * Generates Blood struct literal field initializers (`kind: _, path: _`) for missing fields.
 */
export function buildMissingStructFields(
  fieldNames: string[],
  existingInside: string,
): string[] {
  const out: string[] = [];
  for (const name of fieldNames) {
    if (new RegExp(`\\b${name}\\s*:`).test(existingInside)) continue;
    out.push(`${name}: _`);
  }
  return out;
}
