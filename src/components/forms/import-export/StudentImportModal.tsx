'use client'

import { useState, useRef, useEffect } from 'react'
import * as XLSX from 'xlsx'
import { StudentService, Student } from '@/lib/services/studentService'
import { X, UploadSimple, WarningCircle, CheckCircle, DownloadSimple } from '@phosphor-icons/react'
import { MicrosoftGraphService, MicrosoftConnectRequiredError } from '@/lib/auth/microsoftGraph'
import { useAuth } from '@/lib/auth/AuthContext'
import { useFacultyDepartment } from '@/lib/contexts/FacultyDepartmentContext'
import { peertutorservice } from '@/lib/services/peerTutorService'
import { FacultyService } from '@/lib/services/facultyService'
import MicrosoftSessionBanner from '@/components/auth/MicrosoftSessionBanner'
import { useMicrosoftSession } from '@/lib/hooks/useMicrosoftSession'
import { normalizeYearValue, normalizeSectionValue } from '@/lib/utils/departmentFilter'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'

interface StudentImportModalProps {
  dept: string
  year: string
  section: string
  facultyId?: string
  onClose: () => void
  onSuccess: () => void
}



interface ProcessedStudent {
  student: Student | null
  microsoftUser?: { displayName: string; mail: string; userPrincipalName: string } | null
  name: string
  email?: string
  foundIn: 'local' | 'microsoft' | 'not_found' | 'allocated'
  status: 'valid' | 'missing' | 'allocated'
  year?: string
  section?: string
}

export default function StudentImportModal({
  dept,
  year,
  section,
  facultyId,
  onClose,
  onSuccess
}: StudentImportModalProps) {
  const { user } = useAuth()
  const { activeDepartment } = useFacultyDepartment()
  const effectiveFacultyId = facultyId || activeDepartment?.id
  const [isProcessing, setIsProcessing] = useState(false)
  const [processedData, setProcessedData] = useState<ProcessedStudent[]>([])
  const [showPreview, setShowPreview] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const msSession = useMicrosoftSession(true, 'directory')

  // Prevent background scrolling when modal is open
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [])

  const handleExport = async () => {
    try {
      setIsProcessing(true)
      
      let students: Student[] = []
      // If we are in a specific section context, try to get students for that section initially
      // But we might want to export template for the whole department if needed
      if (dept && year && section) {
        students = await StudentService.getStudentsBySection(dept, year, section, effectiveFacultyId)
      } else {
        students = await StudentService.getStudentsByDepartment(dept, effectiveFacultyId)
      }
      
      const exportData = [
        ['Student Name', 'Student Email', 'Year', 'Section']
      ]
      
      students.forEach(s => {
        exportData.push([s.name, s.email || '', s.year, s.section])
      })

      // If we are exporting a blank template because no data exists, add an example row
      if (students.length === 0) {
        exportData.push(['Example Name', 'example@sonatech.ac.in', '2', 'A'])
      }
      
      const wb = XLSX.utils.book_new()
      const ws = XLSX.utils.aoa_to_sheet(exportData)
      
      ws['!cols'] = [
        { wch: 30 },
        { wch: 35 },
        { wch: 10 },
        { wch: 10 }
      ]
      
      XLSX.utils.book_append_sheet(wb, ws, 'Students')
      const fileName = year && section 
        ? `students_${dept}_${year}_${section}.xlsx`
        : `students_${dept}_template.xlsx`
      XLSX.writeFile(wb, fileName)
      
    } catch (error) {
      logger.error('Error exporting students:', error)
      toast.error('Error exporting data. Please try again.')
    } finally {
      setIsProcessing(false)
    }
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      setIsProcessing(true)
      
      const data = await file.arrayBuffer()
      const workbook = XLSX.read(data)
      const worksheet = workbook.Sheets[workbook.SheetNames[0]]
      const jsonData = XLSX.utils.sheet_to_json(worksheet) as Record<string, unknown>[]
      
      // Get all students in the batch to check for duplicates/existing
      const existingStudents = await StudentService.getStudentsByDepartment(dept, effectiveFacultyId)
      
      const processed: ProcessedStudent[] = []
      const seenEmails = new Set<string>()

      // Helper for case-insensitive column lookup
      const getValue = (row: Record<string, unknown>, targetKey: string) => {
        const key = Object.keys(row).find(k => k.toLowerCase().trim() === targetKey.toLowerCase().trim())
        return key ? row[key] : undefined
      }
      
      for (const row of jsonData) {
        // Try multiple variations for column names
        const name = (getValue(row, 'Student Name') || getValue(row, 'Name') || getValue(row, 'Student') || '') as string
        const email = (getValue(row, 'Student Email') || getValue(row, 'Email') || getValue(row, 'Mail') || '') as string
        const rowYear = (getValue(row, 'Year') || year || '') as string
        const rowSection = (getValue(row, 'Section') || section || '') as string

        const cleanName = name?.toString().trim() || ''
        const cleanEmail = email?.toString().trim() || ''
        const cleanYear = normalizeYearValue(rowYear)
        const cleanSection = normalizeSectionValue(rowSection)
        
        if (!cleanName && !cleanEmail) continue

        // Deduplicate rows by normalized email within the uploaded file
        if (cleanEmail) {
          const emailKey = cleanEmail.toLowerCase()
          if (seenEmails.has(emailKey)) continue
          seenEmails.add(emailKey)
        }
        
        // Use the year and section from the row, or fallback to props
        const targetYear = cleanYear
        const targetSection = cleanSection
        
        if (!targetYear || !targetSection) {
          logger.warn(`Missing year or section for ${cleanName || cleanEmail}`)
        }

        const result = await findStudent(existingStudents, cleanName, cleanEmail, targetYear, targetSection)
        
        processed.push({
          student: result.student,
          microsoftUser: result.microsoftUser,
          name: result.student?.name || result.microsoftUser?.displayName || cleanName || 'Unknown',
          email: result.student?.email || result.microsoftUser?.mail || cleanEmail,
          foundIn: result.foundIn,
          status: result.foundIn === 'allocated' ? 'allocated' : (result.student || result.microsoftUser ? 'valid' : 'missing'),
          year: targetYear,
          section: targetSection
        })
      }
      
      setProcessedData(processed)
      setShowPreview(true)
      
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        msSession.markNeedsConnect(error.message)
        toast.warning('Please connect your Microsoft session before importing.')
        return
      }
      logger.error('Error processing file:', error)
      toast.error('Error processing file. Please check the format and try again.')
    } finally {
      setIsProcessing(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  // Check if a student exists - does NOT create anything, just checks
  const findStudent = async (
    students: Student[],
    name?: string,
    email?: string,
    targetYear?: string,
    targetSection?: string
  ): Promise<{ 
    student: Student | null, 
    microsoftUser: { displayName: string; mail: string; userPrincipalName: string } | null,
    foundIn: 'local' | 'microsoft' | 'not_found' | 'allocated' 
  }> => {
    if (!name && !email) {
      return { student: null, microsoftUser: null, foundIn: 'not_found' }
    }

    // Check if email already exists in other roles within this batch (peer tutors, faculty/admin)
    if (email) {
      const cleanEmail = email.toLowerCase().trim()

      const tutorExists = await peertutorservice.isAlreadypeertutors(cleanEmail, effectiveFacultyId)
      if (tutorExists) {
        logger.info(`❌ Email "${email}" already allocated as PEER TUTOR`)
        return { student: null, microsoftUser: null, foundIn: 'allocated' }
      }

      const facultyExists = await FacultyService.verifyFacultyAccess(cleanEmail, undefined, effectiveFacultyId)
      if (facultyExists) {
        logger.info(`❌ Email "${email}" already allocated as FACULTY/ADMIN`)
        return { student: null, microsoftUser: null, foundIn: 'allocated' }
      }
    }

    // Search local database for students
    if (name) {
      const match = students.find(s => 
        s.name.toLowerCase().trim() === name.toLowerCase().trim() &&
        (!targetYear || s.year === targetYear) && 
        (!targetSection || s.section === targetSection)
      )
      if (match) return { student: match, microsoftUser: null, foundIn: 'local' }
    }
    
    if (email) {
      const match = students.find(s => 
        s.email && s.email.toLowerCase().trim() === email.toLowerCase().trim() &&
        (!targetYear || s.year === targetYear) && 
        (!targetSection || s.section === targetSection)
      )
      if (match) return { student: match, microsoftUser: null, foundIn: 'local' }
    }
    
    // Search Microsoft Graph by Email - DON'T CREATE, just find
    if (email) {
      const microsoftUser = await MicrosoftGraphService.getUserByEmail(email)
      
      if (microsoftUser) {
        return { 
          student: null, 
          microsoftUser: {
            displayName: microsoftUser.displayName,
            mail: microsoftUser.mail || microsoftUser.userPrincipalName,
            userPrincipalName: microsoftUser.userPrincipalName
          }, 
          foundIn: 'microsoft' 
        }
      }
    }

    // Search Microsoft Graph by Name (Exact Match) - DON'T CREATE, just find
    if (name) {
      const microsoftUsers = await MicrosoftGraphService.searchUsers(name)
      const exactMatch = microsoftUsers.find(u => u.displayName.toLowerCase().trim() === name.toLowerCase().trim())
      
      if (exactMatch) {
         // Check if this user is already allocated in this batch
         if (exactMatch.mail) {
            const tutorExists = await peertutorservice.isAlreadypeertutors(exactMatch.mail, effectiveFacultyId)

            if (tutorExists) {
               logger.info(`❌ Name "${name}" (Email: ${exactMatch.mail}) already allocated as PEER TUTOR`)
               return { student: null, microsoftUser: null, foundIn: 'allocated' }
            }
         }

        return { 
          student: null, 
          microsoftUser: {
            displayName: exactMatch.displayName,
            mail: exactMatch.mail || exactMatch.userPrincipalName,
            userPrincipalName: exactMatch.userPrincipalName
          }, 
          foundIn: 'microsoft' 
        }
      }
    }
    
    return { student: null, microsoftUser: null, foundIn: 'not_found' }
  }

  const handleImport = async () => {
    if (!user?.id || !effectiveFacultyId) {
      toast.error('Active batch not selected. Please select a batch and try again.')
      return
    }
    
    try {
      setIsProcessing(true)
      
      const validStudents = processedData.filter(p => p.status === 'valid')
      
      if (validStudents.length === 0) {
        toast.warning('No valid students to import.')
        return
      }
      
      let createdCount = 0
      let existingCount = 0
      let failedCount = 0
      const failedItems: string[] = []
      
      // Now actually create the students from Microsoft users
      for (const item of validStudents) {
        if (item.student) {
          existingCount++
        } else if (item.microsoftUser) {
          try {
            const newStudent = await StudentService.createFromMicrosoftUser(
              {
                displayName: item.microsoftUser.displayName,
                mail: item.microsoftUser.mail,
                userPrincipalName: item.microsoftUser.userPrincipalName,
                id: ''
              },
              effectiveFacultyId,
              dept,
              normalizeYearValue(item.year || year || ''),
              normalizeSectionValue(item.section || section || '')
            )
            
            if (newStudent) {
              createdCount++
            } else {
              failedCount++
              failedItems.push(item.email || item.name)
            }
          } catch (createErr) {
            logger.error('Failed to create student during import:', item.email || item.name, createErr)
            failedCount++
            failedItems.push(item.email || item.name)
          }
        }
      }
      
      if (failedCount > 0) {
        const preview = failedItems.slice(0, 3).join(', ')
        const more = failedItems.length > 3 ? ` (+${failedItems.length - 3} more)` : ''
        toast.error(`Failed to import ${failedCount} student(s): ${preview}${more}. Created ${createdCount}, existing ${existingCount}.`)
        if (createdCount > 0) {
          onSuccess()
        }
        return
      }

      if (createdCount > 0) {
        toast.success(`Successfully imported ${createdCount} new student(s)!${existingCount > 0 ? ` (${existingCount} already existed)` : ''}`)
      } else if (existingCount > 0) {
        toast.info(`All ${existingCount} student(s) already exist in the system.`)
      }
      
      onSuccess()
      onClose()
      
    } catch (error) {
      logger.error('Error importing students:', error)
      toast.error('Error importing students. Please try again.')
    } finally {
      setIsProcessing(false)
    }
  }

  const totalCount = processedData.length
  const foundCount = processedData.filter(p => p.status === 'valid').length
  const microsoftCount = processedData.filter(p => p.foundIn === 'microsoft').length
  const hasMissing = processedData.some(p => p.status === 'missing')

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-8 py-6 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">STUDENT IMPORT/EXPORT</h2>
            <p className="text-xs sm:text-sm text-gray-600 mt-1">
              {dept} • {year} • {section}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 transition-colors p-2 hover:bg-gray-100 rounded-lg"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 [&::-webkit-scrollbar]:hidden scrollbar-none">
          <MicrosoftSessionBanner
            compact
            needsConnect={msSession.needsConnect}
            connected={msSession.connected}
            isChecking={msSession.isChecking}
            isConnecting={msSession.isConnecting}
            msEmail={msSession.msEmail}
            source={msSession.source}
            connectError={msSession.connectError}
            onConnect={msSession.connect}
            purposeLabel="verify and import students from Microsoft"
          />
          {!showPreview ? (
            <div className="space-y-6">
              {/* Excel Format Preview */}
              <div className="bg-gradient-to-br from-gray-50 to-gray-200 border-2 border-gray-200 rounded-xl p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <h4 className="text-lg font-bold text-green-900 uppercase">Excel Template Preview</h4>
                </div>
              
                <div className="bg-white rounded-lg border-2 border-gray-300 overflow-hidden shadow-md">
                  <div className="grid grid-cols-4 bg-gray-600 text-white">
                    <div className="px-4 py-3 border-r border-gray-300 font-bold uppercase text-[10px] text-white">
                      Student Name
                    </div>
                    <div className="px-4 py-3 border-r font-bold uppercase text-[10px] text-white">
                      Student Email
                    </div>
                    <div className="px-4 py-3 border-r font-bold uppercase text-[10px] text-white">
                       Year
                    </div>
                    <div className="px-4 py-3 font-bold uppercase text-[10px] text-white">
                       Section
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-4 border-b border-gray-200 bg-white hover:bg-gray-50 transition-colors">
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-700">RAGUL K</div>
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-600">ragul.23ads@sonatech.ac.in</div>
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-600 text-center">2</div>
                    <div className="px-4 py-2.5 text-xs text-gray-600 text-center">A</div>
                  </div>
                  
                  <div className="grid grid-cols-4 bg-white hover:bg-gray-50 transition-colors">
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-700">KISHORE R</div>
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-600">kishore.23ads@sonatech.ac.in</div>
                    <div className="px-4 py-2.5 border-r border-gray-200 text-xs text-gray-600 text-center">3</div>
                    <div className="px-4 py-2.5 text-xs text-gray-600 text-center">B</div>
                  </div>
                </div>
              </div>

              {/* UploadSimple Section */}
              <div className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center hover:border-blue-400 transition-colors">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <UploadSimple className="w-16 h-16 text-gray-400 mx-auto mb-4" />
                <h4 className="text-lg font-semibold text-gray-900 mb-2">UPLOAD EXCEL FILE</h4>
                <p className="text-sm text-gray-600 mb-4">Click to select or drag and drop</p>
                <div className="flex gap-3 justify-center">
                  <button
                    onClick={handleExport}
                    disabled={isProcessing}
                    className="px-6 py-3 bg-green-600 hover:bg-green-700 text-white rounded-lg font-medium transition-colors disabled:opacity-50 flex items-center gap-2"
                  >
                    <DownloadSimple className="w-4 h-4" />
                    {isProcessing ? 'EXPORT TEMPLATE' : 'EXPORT TEMPLATE'}
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isProcessing}
                    className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
                  >
                    {isProcessing ? 'PROCESSING...' : 'SELECT FILE'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Stats */}
              <div className="bg-white border border-gray-200 rounded-xl p-5">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="bg-white rounded-lg p-3 sm:p-4 border border-gray-200">
                    <div className="text-xs sm:text-sm text-gray-500 font-medium mb-1 sm:mb-2 uppercase tracking-wide">Total</div>
                    <div className="text-2xl sm:text-3xl font-bold text-gray-900 mb-0.5 sm:mb-1">{totalCount}</div>
                    <div className="text-[10px] sm:text-xs text-orange-500 uppercase">students</div>
                  </div>
                  
                  <div className="bg-white rounded-lg p-3 sm:p-4 border border-gray-200">
                    <div className="text-xs sm:text-sm text-gray-600 font-medium mb-1 sm:mb-2 uppercase tracking-wide">Found</div>
                    <div className="text-2xl sm:text-3xl font-bold text-gray-900 mb-0.5 sm:mb-1">{foundCount}</div>
                    <div className="text-[10px] sm:text-xs text-green-600 uppercase">valid</div>
                  </div>
                  
                  <div className="bg-white rounded-lg p-3 sm:p-4 border border-gray-200">
                    <div className="text-xs sm:text-sm text-gray-500 font-medium mb-1 sm:mb-2 uppercase tracking-wide">Microsoft</div>
                    <div className="text-2xl sm:text-3xl font-bold text-gray-900 mb-0.5 sm:mb-1">{microsoftCount}</div>
                    <div className="text-[10px] sm:text-xs text-purple-600 uppercase">added</div>
                  </div>

                   <div className="bg-white rounded-lg p-3 sm:p-4 border border-gray-200">
                    <div className="text-xs sm:text-sm text-gray-500 font-medium mb-1 sm:mb-2 uppercase tracking-wide">Not Found</div>
                    <div className="text-2xl sm:text-3xl font-bold text-gray-900 mb-0.5 sm:mb-1">{processedData.filter(p => p.status === 'missing').length}</div>
                    <div className="text-[10px] sm:text-xs text-red-600 uppercase">missing</div>
                  </div>
                </div>
                
                {hasMissing && (
                  <div className="mt-3 flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg p-3">
                    <WarningCircle className="w-4 h-4 text-red-600 mt-0.5 flex-shrink-0" />
                    <div className="text-xs text-red-800">
                      <strong>{processedData.filter(p => p.status === 'missing').length} STUDENT(S) NOT FOUND</strong>
                      {' '}IN THE SYSTEM OR MICROSOFT.
                    </div>
                  </div>
                )}
              </div>

              {/* Table */}
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Name</th>
                        <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Email</th>
                        <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Year</th>
                        <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Section</th>
                        <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {processedData.map((s, idx) => (
                        <tr key={idx} className="hover:bg-gray-50">
                          <td className="px-6 py-4 whitespace-nowrap">
                            <div className="text-sm font-medium text-gray-900">{s.name}</div>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <div className="text-sm text-gray-600">{s.email || '-'}</div>
                          </td>
                           <td className="px-6 py-4 whitespace-nowrap text-center">
                            <div className="text-sm text-gray-600 font-bold">{s.year || '-'}</div>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-center">
                            <div className="text-sm text-gray-600 font-bold">{s.section || '-'}</div>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            {s.status === 'allocated' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800 border border-yellow-200">
                                <WarningCircle className="w-3 h-3 mr-1" />
                                ALLOCATED
                              </span>
                            ) : s.status === 'missing' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 border border-red-200">
                                <WarningCircle className="w-3 h-3 mr-1" />
                                NOT FOUND IN MICROSOFT
                              </span>
                            ) : s.foundIn === 'microsoft' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-purple-800 border border-purple-200">
                                FROM MICROSOFT
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 border border-gray-200">
                                FOUND LOCALLY
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {showPreview && (
          <div className="px-8 py-6 border-t border-gray-200 flex items-center justify-end gap-3">
            <button
              onClick={() => setShowPreview(false)}
              disabled={isProcessing}
              className="h-12 px-6 bg-gray-500 hover:bg-gray-600 text-white rounded-xl text-sm font-medium transition-all"
            >
              BACK
            </button>
            <button
              onClick={handleImport}
              disabled={isProcessing || foundCount === 0}
              className="h-12 px-6 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-xl text-sm font-medium transition-all flex items-center gap-2"
            >
              <CheckCircle className="w-4 h-4" />
              {isProcessing ? 'IMPORTING...' : `IMPORT ${foundCount} STUDENT(S)`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
