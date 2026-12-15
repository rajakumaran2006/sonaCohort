'use server'

import { calculateLeaderboard, LeaderboardEntry } from "@/lib/leaderboard";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";

export async function getLeaderboardAction(departmentId: string): Promise<LeaderboardEntry[]> {
  try {
    return await calculateLeaderboard(departmentId);
  } catch (error) {
    logger.error("Error in getLeaderboardAction:", error);
    return [];
  }
}

export async function getStudentDepartmentInfoAction(
  email: string,
  studentId?: string,
  facultyId?: string
) {
  const supabase = await createClient();
  let query = supabase
    .from('peer_students')
    .select('id, faculty_id, dept, year')
    .ilike('email', email.trim());

  if (studentId) {
    query = query.eq('id', studentId);
  }
  if (facultyId) {
    query = query.eq('faculty_id', facultyId);
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    logger.error("Error fetching student batch info:", error);
    return null;
  }
  return data;
}
