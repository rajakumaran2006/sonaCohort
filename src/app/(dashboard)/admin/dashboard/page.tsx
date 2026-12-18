'use client'

import { useState, useEffect } from 'react'
import AdminProtectedRoute from '@/components/auth/AdminProtectedRoute'
import Sidebar from '@/components/layout/Sidebar'
import PageHeader from '@/components/layout/PageHeader'
import CreateDepartmentModal from '@/components/forms/modals/CreateDepartmentModal'
import EditDepartmentModal from '@/components/forms/modals/EditDepartmentModal'
import DeleteConfirmationModal from '@/components/forms/modals/DeleteConfirmationModal'

import { DepartmentService } from '@/lib/services/departmentService'
import { peertutorservice } from '@/lib/services/peerTutorService'
import { StudentService } from '@/lib/services/studentService'
import { Department } from '@/lib/types'
import { Button, EmptyState, Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui'
import { AdminDashboardSkeleton } from '@/components/skeletons/AdminDashboardSkeleton'
import { useSidebarCollapsed } from '@/lib/hooks/useSidebarCollapsed'
import { Plus, PencilSimple, Trash, Buildings, Users, GraduationCap, User, CheckCircle, PauseCircle } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'

export default function AdminDashboardPage() {
  return (
    <AdminProtectedRoute>
      <AdminDashboardContent />
    </AdminProtectedRoute>
  )
}

interface DepartmentWithCounts extends Department {
  peer_tutor_count: number
  peer_student_count: number
}

function AdminDashboardContent() {

  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [departments, setDepartments] = useState<DepartmentWithCounts[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [departmentToEdit, setDepartmentToEdit] = useState<DepartmentWithCounts | null>(null)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [departmentToDelete, setDepartmentToDelete] = useState<DepartmentWithCounts | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [totalPeerTutors, setTotalPeerTutors] = useState(0)
  const [totalStudents, setTotalStudents] = useState(0)
  const [isCollapsed, setIsCollapsed] = useSidebarCollapsed()

  const handleEditClick = (department: DepartmentWithCounts) => {
    setDepartmentToEdit(department)
    setEditModalOpen(true)
  }

  // Listen for sidebar toggle events (from sidebar button)
  useEffect(() => {
    const handleSidebarToggle = (e: CustomEvent<{ isCollapsed: boolean }>) => {
       setIsCollapsed(e.detail.isCollapsed)
    }
    window.addEventListener('sidebar-toggle', handleSidebarToggle as EventListener)
    return () => {
      window.removeEventListener('sidebar-toggle', handleSidebarToggle as EventListener)
    }
  }, [setIsCollapsed])

  useEffect(() => {
    loadDepartments()
  }, [])

  const loadDepartments = async () => {
    setIsLoading(true)
    try {
      // Simulate at least some loading time to show off the skeleton if data is too fast
      // (Optional, but good for UX transitions)
      const depts = await DepartmentService.getDepartments()
      
      // Load all peer tutors and students to get counts
      const allpeerTutor = await peertutorservice.getAllpeerTutor()
      const allStudents = await StudentService.getAllStudents()
      
      // Enrich batches with counts matched strictly by faculty_id UUID
      const enrichedDepartments: DepartmentWithCounts[] = depts.map(dept => {
        const peertutorsCount = allpeerTutor.filter(pt => pt.faculty_id === dept.id).length
        const peerStudentCount = allStudents.filter(s => s.faculty_id === dept.id).length
        
        return {
          ...dept,
          peer_tutor_count: peertutorsCount,
          peer_student_count: peerStudentCount
        }
      })
      
      setDepartments(enrichedDepartments)
      setTotalPeerTutors(allpeerTutor.length)
      setTotalStudents(allStudents.length)
    } catch (error) {
      logger.error('Error loading departments:', error)
      setDepartments([]) 
    } finally {
      setIsLoading(false)
    }
  }

  const handleDepartmentCreated = () => {
    loadDepartments()
  }

  const handleDeleteClick = (department: DepartmentWithCounts) => {
    setDepartmentToDelete(department)
    setDeleteModalOpen(true)
  }

  const handleToggleActiveStatus = async (department: DepartmentWithCounts) => {
    const nextActive = department.is_active === false
    setTogglingId(department.id)
    try {
      const updated = await DepartmentService.setDepartmentActiveStatus(department.id, nextActive)
      if (updated) {
        toast.success(`"${department.name}" marked as ${nextActive ? 'Active' : 'Inactive'}`)
        await loadDepartments()
      } else {
        toast.error('Failed to update batch status. Please try again.')
      }
    } catch (error) {
      logger.error('Error toggling batch active status:', error)
      toast.error('An error occurred while updating batch status.')
    } finally {
      setTogglingId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!departmentToDelete) return

    setIsDeleting(true)
    try {
      const success = await DepartmentService.deleteDepartment(departmentToDelete.id)
      if (success) {
        toast.success('Batch deleted successfully')
        setDeleteModalOpen(false)
        setDepartmentToDelete(null)
        loadDepartments()
      } else {
        toast.error('Failed to delete batch. Please try again.')
      }
    } catch (error) {
      logger.error('Error deleting batch:', error)
      toast.error('An error occurred while deleting the batch.')
    } finally {
      setIsDeleting(false)
    }
  }
  
  // Calculate totals
  const totalDepartments = departments.length
  const activeDepartmentsCount = departments.filter(d => d.is_active !== false).length
  const totalFaculty = new Set(
    departments.filter(d => d.is_active !== false).map(d => d.faculty_email?.trim().toLowerCase()).filter(Boolean)
  ).size

  return (
    <div className="min-h-screen bg-[#F8F9FA]">
      {/* Sidebar */}
      <Sidebar 
        isOpen={isSidebarOpen} 
        onClose={() => setIsSidebarOpen(false)}
        onToggleCollapse={() => {}} // State handled via event listener in this component or usage of hook
      />
  
      {/* Main Content */}
      <div 
        suppressHydrationWarning
        className={`transition-all duration-300 ${isCollapsed ? 'lg:ml-20' : 'lg:ml-64'} min-h-screen flex flex-col`}
      >

        {/* Top Header */}
        <PageHeader
          title="DASHBOARD"
          tagline="Manage your batches and faculty members"
          onToggleSidebar={() => setIsSidebarOpen(true)}
          isSidebarCollapsed={isCollapsed}
        >
          <div className="flex items-center gap-3">
             <button 
                onClick={() => setIsModalOpen(true)}
                className="hidden sm:flex items-center gap-2 bg-[#0f291e] hover:bg-[#1a4432] text-white px-4 py-2.5 rounded-xl font-medium transition-all shadow-sm hover:shadow"
             >
                <Plus className="w-4 h-4" />
                <span>New Batch</span>
             </button>
          </div>
        </PageHeader>

        {/* Main Dashboard Content */}
        <main className="flex-1 p-6 overflow-y-auto">
          {isLoading ? (
             <AdminDashboardSkeleton />
          ) : (
            <div className="max-w-7xl mx-auto space-y-6">

              {/* Stats Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                <div className="bg-white rounded-[2rem] p-7 shadow-sm border border-gray-100 hover:shadow-md transition-all duration-300 group">
                   <div className="flex justify-between items-start mb-6">
                      <div className="text-[10px] text-gray-400 uppercase font-black tracking-[0.15em]">Total Batches</div>
                      <div className="p-1.5 bg-gray-50 rounded-lg">
                         <Buildings className="w-3.5 h-3.5 text-gray-400" />
                      </div>
                   </div>
                   <div className="text-4xl font-black text-gray-900 mb-6 tracking-tight">{activeDepartmentsCount}</div>
                   <div className="flex items-center text-[10px] text-black font-black tracking-widest bg-gray-100 w-fit px-3 py-1.5 rounded-xl border border-gray-100/50">
                      <span>ACTIVE OF {totalDepartments} BATCHES</span>
                   </div>
                </div>

                <div className="bg-white rounded-[2rem] p-7 shadow-sm border border-gray-100 hover:shadow-md transition-all duration-300 group">
                   <div className="flex justify-between items-start mb-6">
                      <div className="text-[10px] text-gray-400 uppercase font-black tracking-[0.15em]">Total Faculty</div>
                       <div className="p-1.5 bg-gray-50 rounded-lg">
                         <Users className="w-3.5 h-3.5 text-gray-400" />
                      </div>
                   </div>
                   <div className="text-4xl font-black text-gray-900 mb-6 tracking-tight">{totalFaculty}</div>
                   <div className="flex items-center text-[10px] text-black font-black tracking-widest bg-gray-100 w-fit px-3 py-1.5 rounded-xl border border-gray-100/50">
                      <span>ALLOCATED FACULTY MEMBERS</span>
                   </div>
                </div>

                <div className="bg-white rounded-[2rem] p-7 shadow-sm border border-gray-100 hover:shadow-md transition-all duration-300 group">
                   <div className="flex justify-between items-start mb-6">
                      <div className="text-[10px] text-gray-400 uppercase font-black tracking-[0.15em]">Total Peer Tutors</div>
                      <div className="p-1.5 bg-gray-50 rounded-lg">
                         <GraduationCap className="w-3.5 h-3.5 text-gray-400" />
                      </div>
                   </div>
                   <div className="text-4xl font-black text-gray-900 mb-6 tracking-tight">{totalPeerTutors}</div>
                   <div className="flex items-center text-[10px] text-black font-black tracking-widest bg-gray-100 w-fit px-3 py-1.5 rounded-xl border border-gray-100/50">
                      <span>ACTIVE PEER TUTORS</span>
                   </div>
                </div>

                <div className="bg-white rounded-[2rem] p-7 shadow-sm border border-gray-100 hover:shadow-md transition-all duration-300 group">
                   <div className="flex justify-between items-start mb-6">
                      <div className="text-[10px] text-gray-400 uppercase font-black tracking-[0.15em]">Total Students</div>
                       <div className="p-1.5 bg-gray-50 rounded-lg">
                         <User className="w-3.5 h-3.5 text-gray-400" />
                      </div>
                   </div>
                   <div className="text-4xl font-black text-gray-900 mb-6 tracking-tight">{totalStudents}</div>
                   <div className="flex items-center text-[10px] text-black font-black tracking-widest bg-gray-100 w-fit px-3 py-1.5 rounded-xl border border-gray-100/50">
                      <span>REGISTERED STUDENTS</span>
                   </div>
                </div>
              </div>

              {/* Batches Table Section */}
              <div className="bg-white rounded-[2rem] shadow-sm border border-gray-100 overflow-hidden">
                <div className="p-6 border-b border-gray-50 flex items-center justify-between">
                   <h3 className="text-lg font-bold uppercase text-gray-900">Current Batches</h3>
                   <Button 
                      onClick={() => setIsModalOpen(true)}
                      className="sm:hidden"
                      size="sm"
                   >
                     <Plus className="w-4 h-4" />
                   </Button>
                </div>
                
                <div className="p-0">
                  {departments.length === 0 ? (
                    <div className="p-12 flex flex-col items-center justify-center text-center">
                      <EmptyState
                        title="NO BATCHES"
                        action={
                          <Button onClick={() => setIsModalOpen(true)}>
                            CREATE
                          </Button>
                        }
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader className="bg-gray-50/50">
                          <TableRow className="border-gray-100 hover:bg-transparent">
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4 pl-6">Batch Name</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4">Status</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4">Faculty Member</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4">Email</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4 text-center">Tutors</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4 text-center">Students</TableHead>
                            <TableHead className="text-xs font-bold text-gray-400 uppercase tracking-wider py-4">Created</TableHead>
                            <TableHead className="text-right text-xs font-bold text-gray-400 uppercase tracking-wider py-4 pr-6">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {departments.map((department) => {
                            const isActive = department.is_active !== false
                            const isToggling = togglingId === department.id
                            return (
                            <TableRow key={department.id} className={`border-gray-50 hover:bg-gray-50/50 transition-colors ${!isActive ? 'opacity-65' : ''}`}>
                              <TableCell className="pl-6 py-4">
                                <div className="text-sm font-bold text-gray-900">{department.name}</div>
                              </TableCell>
                              <TableCell className="py-4">
                                <button
                                  type="button"
                                  disabled={isToggling}
                                  onClick={() => handleToggleActiveStatus(department)}
                                  title={isActive ? 'Click to set batch Inactive' : 'Click to set batch Active'}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all border cursor-pointer ${
                                    isActive
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                      : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200'
                                  } ${isToggling ? 'opacity-50 cursor-wait' : ''}`}
                                >
                                  {isActive ? (
                                    <CheckCircle weight="fill" className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <PauseCircle weight="fill" className="w-3.5 h-3.5 text-gray-500" />
                                  )}
                                  <span>{isToggling ? 'Updating...' : isActive ? 'Active' : 'Inactive'}</span>
                                </button>
                              </TableCell>
                              <TableCell className="py-4">
                                <div className="text-sm font-medium text-gray-900">{department.faculty_name}</div>
                              </TableCell>
                              <TableCell className="py-4">
                                <div className="text-sm text-gray-500">{department.faculty_email}</div>
                              </TableCell>
                              <TableCell className="py-4 text-center">
                                <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-black">
                                  {department.peer_tutor_count}
                                </span>
                              </TableCell>
                              <TableCell className="py-4 text-center">
                                <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-black">
                                  {department.peer_student_count}
                                </span>
                              </TableCell>
                              <TableCell className="py-4">
                                <div className="text-sm text-gray-500 font-medium">
                                  {new Date(department.created_at).toLocaleDateString()}
                                </div>
                              </TableCell>
                              <TableCell className="text-right py-4 pr-6">
                                <div className="flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    disabled={isToggling}
                                    onClick={() => handleToggleActiveStatus(department)}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all duration-200 ${
                                      isActive
                                        ? 'text-amber-700 bg-amber-50 hover:bg-amber-100'
                                        : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                    }`}
                                    title={isActive ? 'Set Batch Inactive' : 'Set Batch Active'}
                                  >
                                    {isActive ? 'Deactivate' : 'Set Active'}
                                  </button>
                                  <button
                                    onClick={() => handleEditClick(department)}
                                    className="p-2 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all duration-200"
                                    title="Edit Batch / Incharge"
                                  >
                                    <PencilSimple className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteClick(department)}
                                    className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all duration-200"
                                    title="Delete Batch"
                                  >
                                    <Trash className="w-4 h-4" />
                                  </button>
                                </div>
                              </TableCell>
                            </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Create Department Modal */}
      <CreateDepartmentModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={handleDepartmentCreated}
      />

      {/* Edit Department Modal */}
      <EditDepartmentModal
        isOpen={editModalOpen}
        onClose={() => {
          setEditModalOpen(false)
          setDepartmentToEdit(null)
        }}
        onSuccess={loadDepartments}
        department={departmentToEdit}
      />

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        isOpen={deleteModalOpen}
        onClose={() => {
          setDeleteModalOpen(false)
          setDepartmentToDelete(null)
        }}
        onConfirm={handleConfirmDelete}
        title="Delete Batch"
        type="item"
        itemsToDelete={departmentToDelete ? [{
          name: departmentToDelete.name,
          additionalInfo: `Faculty: ${departmentToDelete.faculty_name} • ${departmentToDelete.peer_tutor_count} tutors • ${departmentToDelete.peer_student_count} students`
        }] : []}
        isLoading={isDeleting}
      />
    </div>
  )
}
