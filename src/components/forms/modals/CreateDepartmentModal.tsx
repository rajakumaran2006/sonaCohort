'use client'

import { useState, useEffect, useCallback } from 'react'
import { MicrosoftGraphService, MicrosoftConnectRequiredError } from '@/lib/auth/microsoftGraph'
import { DepartmentService } from '@/lib/services/departmentService'
import { MicrosoftUser, CreateDepartmentData } from '@/lib/types'
import { Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, Input, Button } from '@/components/ui'
import MicrosoftSessionBanner from '@/components/auth/MicrosoftSessionBanner'
import { useMicrosoftSession } from '@/lib/hooks/useMicrosoftSession'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'

interface CreateDepartmentModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
}

export default function CreateDepartmentModal({ isOpen, onClose, onSuccess }: CreateDepartmentModalProps) {
  const [departmentName, setDepartmentName] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [facultySearch, setFacultySearch] = useState('')
  const [searchResults, setSearchResults] = useState<MicrosoftUser[]>([])
  const [selectedFaculty, setSelectedFaculty] = useState<MicrosoftUser | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isSearching, setIsSearching] = useState(false)

  const searchFaculty = useCallback(async () => {
    if (facultySearch.length < 2) return
    
    setIsSearching(true)
    try {
      const users = await MicrosoftGraphService.searchUsers(facultySearch)
      setSearchResults(users)
      
      if (users.length === 0) {
        logger.info('No faculty members found for query:', facultySearch)
      }
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        msSession.markNeedsConnect(error.message)
        setSearchResults([])
        return
      }
      logger.error('Error searching faculty:', error)
      setSearchResults([])
    } finally {
      setIsSearching(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facultySearch])

  const msSession = useMicrosoftSession(isOpen, 'directory', () => {
    if (facultySearch.length >= 2) {
      void searchFaculty()
    }
  })

  useEffect(() => {
    if (facultySearch.length >= 2) {
      searchFaculty()
    } else {
      setSearchResults([])
    }
  }, [facultySearch, searchFaculty])

  const handleFacultySelect = (faculty: MicrosoftUser) => {
    setSelectedFaculty(faculty)
    setFacultySearch(faculty.displayName)
    setSearchResults([])
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    
    if (!departmentName.trim() || !selectedFaculty) {
      return
    }

    setIsLoading(true)
    try {
      const departmentData: CreateDepartmentData = {
        name: departmentName.trim(),
        faculty_name: selectedFaculty.displayName,
        faculty_email: (selectedFaculty.mail || selectedFaculty.userPrincipalName).trim().toLowerCase(),
        is_active: isActive,
      }

      const newDepartment = await DepartmentService.createDepartment(departmentData)
      
      if (newDepartment) {
        toast.success('Batch created successfully')
        onSuccess()
        onClose()
        resetForm()
      } else {
        toast.error('Failed to create batch. Please check if the batch name already exists.')
      }
    } catch (error) {
      logger.error('Error creating batch:', error)
      toast.error('Error creating batch. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const resetForm = () => {
    setDepartmentName('')
    setIsActive(true)
    setFacultySearch('')
    setSelectedFaculty(null)
    setSearchResults([])
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="md">
      <ModalHeader onClose={onClose}>
        <ModalTitle>Create Batch</ModalTitle>
      </ModalHeader>

      <ModalBody>
        <form onSubmit={handleSubmit} className="space-y-6">
          <Input
            label="Batch Name"
            type="text"
            value={departmentName}
            onChange={(e) => setDepartmentName(e.target.value)}
            placeholder="Enter batch name"
            required
            className="rounded-xl border-gray-200 focus:border-[#0f291e] focus:ring-[#0f291e]/20"
          />

          <div>
            <label className="block text-sm font-bold text-gray-700 mb-2 uppercase tracking-wide text-[11px]">
              Faculty Member
            </label>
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
              purposeLabel="search and select a faculty incharge from Microsoft"
            />
            <div className="relative">
              <input
                type="text"
                value={facultySearch}
                onChange={(e) => {
                  const val = e.target.value
                  setFacultySearch(val)
                  if (selectedFaculty && val !== selectedFaculty.displayName) {
                    setSelectedFaculty(null)
                  }
                }}
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-[#0f291e]/10 focus:border-[#0f291e] transition-all"
                placeholder="Search for faculty member"
                required
              />
              
              {isSearching && (
                <div className="absolute right-4 top-3.5">
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-[#0f291e]"></div>
                </div>
              )}
            </div>

              {/* Search Results */}
              {searchResults.length > 0 && (
                <div className="mt-2 border border-gray-100 rounded-xl max-h-48 overflow-y-auto bg-white shadow-lg custom-scrollbar">
                  {searchResults.map((user) => (
                    <div
                      key={user.id}
                      onClick={() => handleFacultySelect(user)}
                      className="px-4 py-3 hover:bg-gray-50 cursor-pointer border-b border-gray-50 last:border-b-0 transition-colors flex flex-col gap-0.5"
                    >
                      <div className="font-bold text-sm text-gray-900">{user.displayName}</div>
                      <div className="text-xs text-gray-500 font-medium">{user.mail || user.userPrincipalName}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Selected Faculty */}
              {selectedFaculty && (
                <div className="mt-3 p-3 bg-emerald-50/50 border border-emerald-100 rounded-xl flex items-center justify-between group">
                   <div>
                      <div className="text-sm font-bold text-emerald-900">{selectedFaculty.displayName}</div>
                      <div className="text-xs text-emerald-700 font-medium">{selectedFaculty.mail || selectedFaculty.userPrincipalName}</div>
                   </div>
                   <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                </div>
              )}
          </div>

          <label className="flex items-center justify-between p-4 rounded-2xl border border-gray-200 bg-gray-50/60 cursor-pointer hover:border-[#0f291e]/40 transition-colors">
            <div>
              <div className="text-sm font-bold text-gray-900">Set as Active Batch</div>
              <div className="text-xs text-gray-500">Make visible immediately in student, peer tutor, and faculty portals</div>
            </div>
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="w-5 h-5 accent-[#0f291e] rounded cursor-pointer"
            />
          </label>
        </form>
      </ModalBody>

      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={isLoading || !departmentName.trim() || !selectedFaculty}
          loading={isLoading}
          onClick={handleSubmit}
        >
          {isLoading ? 'Creating...' : 'Create Batch'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
