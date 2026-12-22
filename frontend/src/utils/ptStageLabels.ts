/**
 * Display-only normalizer for PT stage names in dynamically rendered
 * database statuses and historical notification messages.
 *
 * Preserves stored database values and internal identifiers untouched.
 */
export function formatPTStageText(value: string): string {
  if (!value) return value;
  return value
    .replace(/Order pre-testing approved\. Ready for Final PT Test\./gi, 'Order PT Pretesting approved. Ready for PT Final Testing.')
    .replace(/\bFinal PT Testing\b/gi, 'PT Final Testing')
    .replace(/\bFinal PT Test\b/gi, 'PT Final Testing')
    .replace(/\bPT Pre-Testing\b/gi, 'PT Pretesting')
    .replace(/\bPT Pre-Test\b/gi, 'PT Pretesting')
    .replace(/\bPT Pretest\b/gi, 'PT Pretesting')
    .replace(/\bPT Testing\b/gi, 'PT Final Testing')
    .replace(/\bPT Test\b/gi, 'PT Final Testing')
    .replace(/\bPT Final\b(?!\s+Testing)/gi, 'PT Final Testing');
}
