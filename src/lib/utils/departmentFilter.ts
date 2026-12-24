/**
 * Batch / Department Filter Utility
 * Provides helpers to construct strict Supabase/PostgREST query filters
 * and in-memory predicates that isolate records to the active batch (departments.id).
 *
 * Strict isolation rules:
 * 1. When a valid batch UUID (`facultyId`) is provided, filter EXCLUSIVELY by `faculty_id = facultyId`.
 *    Never OR with `dept.eq` and never fall back to base/suffix department names.
 * 2. Only when `facultyId` is absent/invalid, fall back to exact escaped `dept` name matching.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DepartmentInfo {
  cleanDept: string
  baseDept: string
  isSuffixDept: boolean
}

export function isValidUUID(value?: string | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()))
}

export function escapePostgrestString(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Extracts clean department/batch name (decoded and trimmed).
 */
export function getDepartmentNames(dept?: string): DepartmentInfo {
  let cleanDept = (dept || '').trim()
  try {
    cleanDept = decodeURIComponent(cleanDept)
  } catch {
    // Ignore decode error
  }
  return {
    cleanDept,
    baseDept: cleanDept,
    isSuffixDept: false,
  }
}

/**
 * Checks whether a Supabase/PostgREST error indicates a missing column or function
 * (used when code runs before the latest SQL migration is applied).
 */
export function isMissingSchemaError(error: { code?: string; message?: string; details?: string } | null | undefined): boolean {
  if (!error) return false
  const code = error.code || ''
  const msg = (error.message || '').toLowerCase()
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the') ||
    msg.includes('schema cache')
  )
}

/**
 * Builds a PostgREST `.or()` filter string for querying Supabase tables.
 * When `facultyId` is a valid UUID, strictly filters by `faculty_id.eq.<UUID>`.
 */
export function buildDepartmentFilter(
  dept?: string,
  facultyId?: string,
  tablePrefix?: string
): string | null {
  const colFaculty = tablePrefix ? `${tablePrefix}.faculty_id` : 'faculty_id'
  const colDept = tablePrefix ? `${tablePrefix}.dept` : 'dept'

  if (isValidUUID(facultyId)) {
    return `${colFaculty}.eq.${facultyId.trim()}`
  }

  const { cleanDept } = getDepartmentNames(dept)
  if (cleanDept) {
    return `${colDept}.eq."${escapePostgrestString(cleanDept)}"`
  }

  return null
}

/**
 * In-memory predicate to check if a record belongs strictly to the target batch.
 */
export function matchesDepartment(
  recordDept?: string | null,
  recordFacultyId?: string | null,
  targetDept?: string,
  targetFacultyId?: string
): boolean {
  if (!targetDept && !targetFacultyId) return true

  if (isValidUUID(targetFacultyId)) {
    return Boolean(recordFacultyId && recordFacultyId.trim().toLowerCase() === targetFacultyId.trim().toLowerCase())
  }

  const { cleanDept } = getDepartmentNames(targetDept)
  if (!cleanDept) return true

  const normRecordDept = (recordDept || '').trim().toLowerCase()
  return normRecordDept === cleanDept.toLowerCase()
}

/**
 * Normalizes year labels to canonical DB format ('1' | '2' | '3' | '4').
 * Examples: "2nd Year" -> "2", "Year 2" -> "2", "II" -> "2", "3rd" -> "3".
 */
export function normalizeYearValue(raw?: string | number | null): string {
  const s = (raw ?? '').toString().trim()
  if (!s) return ''
  const upper = s.toUpperCase().replace(/\bYEAR\b/g, '').replace(/\bYR\.?\b/g, '').trim()
  if (upper === 'I' || upper === '1ST' || upper === 'FIRST' || upper === '1') return '1'
  if (upper === 'II' || upper === '2ND' || upper === 'SECOND' || upper === '2') return '2'
  if (upper === 'III' || upper === '3RD' || upper === 'THIRD' || upper === '3') return '3'
  if (upper === 'IV' || upper === '4TH' || upper === 'FOURTH' || upper === '4') return '4'
  const digitMatch = upper.match(/\b([1-4])(?:ST|ND|RD|TH)?\b/)
  return digitMatch ? digitMatch[1] : s
}

/**
 * Normalizes section labels to canonical DB format ('A' | 'B' | 'C' | ...).
 * Examples: "Section A" -> "A", "sec. b" -> "B", "c" -> "C".
 */
export function normalizeSectionValue(raw?: string | null): string {
  const s = (raw ?? '').toString().trim()
  if (!s) return ''
  const cleaned = s.replace(/\bsec(?:tion)?\.?\b/gi, '').trim()
  return cleaned ? cleaned.toUpperCase() : s.toUpperCase()
}
