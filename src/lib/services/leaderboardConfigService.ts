import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'

export interface ExamConfigItem {
  exam_id: string
  exam_name: string
  included: boolean
  weight: number // contribution among included exams, must sum to 100
}

export interface LeaderboardScoringConfig {
  id?: string
  department: string
  department_id?: string | null
  scheduled_classes_weight: number
  additional_classes_weight: number
  exam_weight: number
  feedback_weight: number
  exam_config: ExamConfigItem[]
  created_at?: string
  updated_at?: string
}

export interface TutorScoreInput {
  classStats: {
    totalClasses: number
    completedClasses: number
    pendingClasses?: number
    upcomingClasses?: number
    overdueClasses?: number
  }
  additionalClassesCount: number
}

export interface ExamSummaryForScoring {
  exam_id: string
  peer_tutor_id: string
  ascend_score: number
}

const DEFAULT_CONFIG: Omit<LeaderboardScoringConfig, 'id' | 'department' | 'created_at' | 'updated_at'> = {
  scheduled_classes_weight: 100,
  additional_classes_weight: 0,
  exam_weight: 0,
  feedback_weight: 0,
  exam_config: [],
}

export class LeaderboardConfigService {

  /**
   * Get the scoring config for a batch (keyed by department_id when available, fallback department name).
   */
  static async getConfig(department: string, departmentId?: string): Promise<LeaderboardScoringConfig> {
    try {
      const supabase = createClient()

      if (isValidUUID(departmentId)) {
        const { data: byId, error: byIdErr } = await supabase
          .from('leaderboard_scoring_config')
          .select('*')
          .eq('department_id', departmentId)
          .maybeSingle()

        if (!byIdErr && byId) {
          return {
            ...byId,
            feedback_weight: byId.feedback_weight ?? 0,
            exam_config: byId.exam_config || [],
          } as LeaderboardScoringConfig
        }
        if (byIdErr && !isMissingSchemaError(byIdErr)) {
          logger.error('Error fetching leaderboard config by department_id:', byIdErr)
        }
      }

      const { data, error } = await supabase
        .from('leaderboard_scoring_config')
        .select('*')
        .eq('department', department)
        .limit(1)
        .maybeSingle()

      if (error || !data) {
        logger.info('No leaderboard config found for batch, using defaults:', { department, departmentId })
        return { department, department_id: departmentId || null, ...DEFAULT_CONFIG }
      }

      // Do not leak a config belonging to a different batch UUID
      if (isValidUUID(departmentId) && isValidUUID(data.department_id) && data.department_id !== departmentId) {
        return { department, department_id: departmentId, ...DEFAULT_CONFIG }
      }

      return {
        ...data,
        feedback_weight: data.feedback_weight ?? 0,
        exam_config: data.exam_config || [],
      } as LeaderboardScoringConfig
    } catch (error) {
      logger.error('Error fetching leaderboard config:', error)
      return { department, department_id: departmentId || null, ...DEFAULT_CONFIG }
    }
  }

  /**
   * Upsert the scoring config for a batch (keyed by department_id when available).
   */
  static async upsertConfig(
    department: string,
    config: {
      scheduled_classes_weight: number
      additional_classes_weight: number
      exam_weight: number
      feedback_weight: number
      exam_config: ExamConfigItem[]
    },
    departmentId?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const total =
        config.scheduled_classes_weight +
        config.additional_classes_weight +
        config.exam_weight +
        config.feedback_weight
      if (total !== 100) {
        return { success: false, error: `Main weights must sum to 100 (currently ${total})` }
      }

      // Validate exam config weights if exam_weight > 0
      if (config.exam_weight > 0) {
        const includedExams = config.exam_config.filter(e => e.included)
        if (includedExams.length === 0) {
          return { success: false, error: 'At least one exam must be included when exam weight > 0' }
        }
        const examTotal = includedExams.reduce((sum, e) => sum + e.weight, 0)
        if (examTotal !== 100) {
          return { success: false, error: `Included exam weights must sum to 100 (currently ${examTotal})` }
        }
      }

      const supabase = createClient()
      const basePayload = {
        department,
        scheduled_classes_weight: config.scheduled_classes_weight,
        additional_classes_weight: config.additional_classes_weight,
        exam_weight: config.exam_weight,
        feedback_weight: config.feedback_weight,
        exam_config: config.exam_config,
        updated_at: new Date().toISOString(),
      }

      if (isValidUUID(departmentId)) {
        // Check existing row by department_id first so it works cleanly with partial unique index
        const { data: existing, error: selErr } = await supabase
          .from('leaderboard_scoring_config')
          .select('id')
          .eq('department_id', departmentId)
          .maybeSingle()

        if (!selErr) {
          if (existing?.id) {
            const { error: updErr } = await supabase
              .from('leaderboard_scoring_config')
              .update({ ...basePayload, department_id: departmentId })
              .eq('id', existing.id)
            if (!updErr) return { success: true }
            return { success: false, error: updErr.message }
          } else {
            const { error: insErr } = await supabase
              .from('leaderboard_scoring_config')
              .insert({ ...basePayload, department_id: departmentId })
            if (!insErr) return { success: true }
            if (!isMissingSchemaError(insErr)) {
              return { success: false, error: insErr.message }
            }
          }
        } else if (!isMissingSchemaError(selErr)) {
          return { success: false, error: selErr.message }
        }
      }

      const { error } = await supabase
        .from('leaderboard_scoring_config')
        .upsert(basePayload, { onConflict: 'department' })

      if (error) {
        logger.error('Error upserting leaderboard config:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        })
        return { success: false, error: error.message }
      }

      return { success: true }
    } catch (error) {
      logger.error('Error in upsertConfig:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  }

  /**
   * Calculate a tutor's leaderboard score (out of 100) based on the config.
   *
   * @param tutor - tutor class stats and additional class count
   * @param config - scoring config with weights
   * @param examSummaries - optional array of exam summaries for this tutor
   * @param feedbackAvgRating - optional average feedback star rating (0-5) from students
   * @returns an object containing the final score and its breakdown
   */
  static calculateScore(
    tutor: TutorScoreInput,
    config: LeaderboardScoringConfig,
    examSummaries?: ExamSummaryForScoring[],
    feedbackAvgRating?: number
  ): {
    finalScore: number,
    breakdown: {
      scheduledScore: number,
      scheduledWeighted: number,
      additionalScore: number,
      additionalWeighted: number,
      examScore: number,
      examWeighted: number,
      feedbackScore: number,
      feedbackWeighted: number,
    }
  } {
    // 1. Scheduled Classes Score (0-100): completion percentage
    const completed = tutor.classStats?.completedClasses || 0
    const total = tutor.classStats?.totalClasses || 0
    const scheduledScoreRaw = total > 0 ? (completed / total) * 100 : 0
    const scheduledScore = Math.round(scheduledScoreRaw * 10) / 10
    const scheduledWeightedRaw = (scheduledScore * config.scheduled_classes_weight) / 100
    const scheduledWeighted = Math.round(scheduledWeightedRaw * 10) / 10

    // 2. Additional Classes Score (0-100): capped at 100, multiplier of 10
    const additionalCount = tutor.additionalClassesCount || 0
    const additionalScoreRaw = Math.min(additionalCount * 10, 100)
    const additionalScore = Math.round(additionalScoreRaw * 10) / 10
    const additionalWeightedRaw = (additionalScore * config.additional_classes_weight) / 100
    const additionalWeighted = Math.round(additionalWeightedRaw * 10) / 10

    // 3. Exam Score (0-100): weighted average of included exams' ascend scores
    let examScoreRaw = 0
    if (config.exam_weight > 0 && config.exam_config.length > 0 && examSummaries) {
      const includedExams = config.exam_config.filter(e => e.included)
      if (includedExams.length > 0) {
        let weightedSum = 0
        for (const examCfg of includedExams) {
          const summary = examSummaries.find(s => s.exam_id === examCfg.exam_id)
          // Ascend score is 0-10, normalize to 0-100
          const normalizedScore = summary ? (summary.ascend_score / 10) * 100 : 0
          weightedSum += normalizedScore * (examCfg.weight / 100)
        }
        examScoreRaw = weightedSum
      }
    }
    const examScore = Math.round(examScoreRaw * 10) / 10
    const examWeightedRaw = (examScore * config.exam_weight) / 100
    const examWeighted = Math.round(examWeightedRaw * 10) / 10

    // 4. Feedback Score (0-100): avg star rating (0-5) converted to percentage
    //    feedbackAvgRating is 0-5, so (avg / 5) * 100 = percentage
    const feedbackWeight = config.feedback_weight ?? 0
    let feedbackScoreRaw = 0
    if (feedbackWeight > 0 && feedbackAvgRating !== undefined && feedbackAvgRating !== null) {
      feedbackScoreRaw = (feedbackAvgRating / 5) * 100
    }
    const feedbackScore = Math.round(feedbackScoreRaw * 10) / 10
    const feedbackWeightedRaw = (feedbackScore * feedbackWeight) / 100
    const feedbackWeighted = Math.round(feedbackWeightedRaw * 10) / 10

    // Final score out of 100
    const finalScoreRaw = scheduledWeighted + additionalWeighted + examWeighted + feedbackWeighted
    const finalScore = Math.round(finalScoreRaw * 10) / 10

    return {
      finalScore,
      breakdown: {
        scheduledScore,
        scheduledWeighted,
        additionalScore,
        additionalWeighted,
        examScore,
        examWeighted,
        feedbackScore,
        feedbackWeighted,
      }
    }
  }

  /**
   * Returns the default config (for resetting).
   */
  static getDefaultConfig(): Omit<LeaderboardScoringConfig, 'id' | 'department' | 'created_at' | 'updated_at'> {
    return { ...DEFAULT_CONFIG, exam_config: [] }
  }
}
