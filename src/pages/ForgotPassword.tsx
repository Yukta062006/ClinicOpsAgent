import React, { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import {
  EnvelopeIcon,
  ArrowLeftIcon,
  CheckCircleIcon,
  LockClosedIcon,
  KeyIcon,
  PhoneIcon,
  EyeIcon,
  EyeSlashIcon
} from '@heroicons/react/24/outline'
import { apiAuth } from '../utils/api'

export default function ForgotPassword() {
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request')
  const [email, setEmail] = useState('')
  const [recoveryFactor, setRecoveryFactor] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [devCodeHint, setDevCodeHint] = useState('')
  const [devWarning, setDevWarning] = useState('')
  const [serverMessage, setServerMessage] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [doneMessage, setDoneMessage] = useState('')
  const navigate = useNavigate()

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please provide a valid registered email address.')
      return
    }

    setIsLoading(true)
    setError('')
    setDevCodeHint('')
    setDevWarning('')

    try {
      const factor = recoveryFactor.trim()
      const isDob = /^\d{4}-\d{2}-\d{2}$/.test(factor)
      const res = await apiAuth.forgotPassword({
        identifier: trimmedEmail,
        ...(factor ? (isDob ? { date_of_birth: factor } : { phone: factor }) : {}),
      })

      if (!res.success || !res.data) {
        setError(res.error || 'Failed to request password reset. Please try again.')
        return
      }

      setServerMessage(res.data.message)
      if (res.data.devCode) {
        setDevCodeHint(res.data.devCode)
        setResetCode(res.data.devCode)
      }
      if (res.data.warning) {
        setDevWarning(res.data.warning)
      }
      setStep('reset')
    } catch (err: any) {
      setError(err?.message || 'Failed to request password reset. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!resetCode.trim()) {
      setError('Please enter the 8-digit reset code.')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.')
      return
    }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('New password must contain at least one letter and one number.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please re-enter them.')
      return
    }

    setIsLoading(true)
    try {
      const res = await apiAuth.resetPassword(resetCode.trim(), newPassword)
      if (!res.success || !res.data) {
        setError(res.error || 'Unable to reset password. Please check your code and try again.')
        return
      }
      setDoneMessage(res.data.message || 'Your password has been reset successfully.')
      setStep('done')
    } catch (err: any) {
      setError(err?.message || 'Unable to reset password. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  if (step === 'done') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF9F5] p-4 font-sans">
        <div className="bg-white rounded-3xl shadow-xl border border-[#E2ECE4] w-full max-w-md p-8 sm:p-10 text-center">
          <div className="w-16 h-16 bg-[#EFF5EE] rounded-2xl flex items-center justify-center mx-auto mb-4 text-[#1B3E2F]">
            <CheckCircleIcon className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-serif font-bold text-[#1B3E2F] mb-2">Password Updated</h2>
          <p className="text-sm text-[#5A6D62] mb-6 leading-relaxed">
            {doneMessage}
          </p>
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="w-full bg-[#1B3E2F] text-white py-3 rounded-xl font-medium text-sm hover:bg-[#143024] transition-all"
          >
            Back to Login
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAF9F5] p-4 font-sans">
      <div className="bg-white rounded-3xl shadow-xl border border-[#E2ECE4] w-full max-w-md p-8 sm:p-10">
        <Link
          to="/login"
          className="inline-flex items-center space-x-2 text-xs font-semibold text-[#5A6D62] hover:text-[#1B3E2F] mb-6 transition-colors"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          <span>Back to Login</span>
        </Link>

        <div className="text-center mb-6">
          <div className="w-12 h-12 bg-[#1B3E2F] rounded-2xl flex items-center justify-center mx-auto mb-3 text-white shadow-sm">
            {step === 'request' ? <EnvelopeIcon className="w-6 h-6" /> : <KeyIcon className="w-6 h-6" />}
          </div>
          <h1 className="text-2xl font-serif font-bold text-[#1B3E2F]">
            {step === 'request' ? 'Reset Password' : 'Enter Reset Code'}
          </h1>
          <p className="text-xs text-[#5A6D62] mt-1.5 leading-relaxed">
            {step === 'request'
              ? 'Enter your registered email and verification phone number or date of birth to receive a reset code.'
              : serverMessage || 'Enter the 8-digit reset code and choose a new password.'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
            {error}
          </div>
        )}

        {step === 'reset' && devCodeHint && (
          <div className="mb-4 p-3 bg-[#EFF5EE] border border-[#CFE0D3] rounded-xl text-xs text-[#1B3E2F] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Local Reset Code:</span>
              <span className="font-mono font-bold text-sm tracking-wider">{devCodeHint}</span>
            </div>
            {devWarning && <p className="text-[10px] text-[#5A6D62]">{devWarning}</p>}
          </div>
        )}

        {step === 'request' ? (
          <form onSubmit={handleRequestCode} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <EnvelopeIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#829489]" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F8FAF7] border border-[#E2ECE4] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1B3E2F] text-[#1E2D25]"
                  placeholder="e.g. yukta@clinicops.com"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1.5">
                Phone Number or Date of Birth
              </label>
              <div className="relative">
                <PhoneIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#829489]" />
                <input
                  type="text"
                  value={recoveryFactor}
                  onChange={(e) => setRecoveryFactor(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F8FAF7] border border-[#E2ECE4] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1B3E2F] text-[#1E2D25]"
                  placeholder="+91 98201 45892 or YYYY-MM-DD"
                />
              </div>
              <p className="text-[10px] text-[#5A6D62] mt-1">
                Required if your account has a phone number or date of birth on file.
              </p>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-[#1B3E2F] text-white py-3 rounded-xl font-medium text-sm hover:bg-[#143024] transition-all shadow-sm flex items-center justify-center space-x-2 disabled:opacity-70"
            >
              {isLoading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <span>Send Reset Instructions</span>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1.5">
                Reset Code
              </label>
              <div className="relative">
                <KeyIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#829489]" />
                <input
                  type="text"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F8FAF7] border border-[#E2ECE4] rounded-xl text-sm font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-[#1B3E2F] text-[#1E2D25]"
                  placeholder="Enter 8-digit reset code"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1.5">
                New Password
              </label>
              <div className="relative">
                <LockClosedIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#829489]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 bg-[#F8FAF7] border border-[#E2ECE4] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1B3E2F] text-[#1E2D25]"
                  placeholder="At least 8 characters (letter + number)"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#829489] hover:text-[#1E2D25]"
                >
                  {showPassword ? <EyeSlashIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1.5">
                Confirm New Password
              </label>
              <div className="relative">
                <LockClosedIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#829489]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F8FAF7] border border-[#E2ECE4] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1B3E2F] text-[#1E2D25]"
                  placeholder="Re-enter your new password"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-[#1B3E2F] text-white py-3 rounded-xl font-medium text-sm hover:bg-[#143024] transition-all shadow-sm flex items-center justify-center space-x-2 disabled:opacity-70"
            >
              {isLoading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <span>Update Password</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setStep('request')
                setError('')
              }}
              className="w-full text-center text-xs font-semibold text-[#5A6D62] hover:text-[#1B3E2F]"
            >
              Use a different email or request a new code
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
