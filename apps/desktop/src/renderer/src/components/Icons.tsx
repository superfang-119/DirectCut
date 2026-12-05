import React from 'react'

interface IconProps {
  size?: number
}

const common = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}

export const SelectIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...common}>
    <path d="M3.5 2.5L12.5 8.5L8.2 9.4L6.3 13.5L3.5 2.5Z" />
  </svg>
)

export const BladeIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...common}>
    <circle cx="4.5" cy="4.5" r="1.8" />
    <circle cx="4.5" cy="11.5" r="1.8" />
    <path d="M6 5.5L13 11.5M6 10.5L13 4.5" />
  </svg>
)

export const SparkIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...common}>
    <path d="M8 2L9.4 6.6L14 8L9.4 9.4L8 14L6.6 9.4L2 8L6.6 6.6L8 2Z" />
  </svg>
)

export const PlayIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
    <path d="M4.5 2.8L13 8L4.5 13.2V2.8Z" />
  </svg>
)

export const PauseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
    <rect x="4" y="3" width="2.8" height="10" rx="0.8" />
    <rect x="9.2" y="3" width="2.8" height="10" rx="0.8" />
  </svg>
)

export const FolderOpenIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...common}>
    <path d="M2.2 4.2H6.3L7.6 5.6H13.8V12.2H2.2V4.2Z" />
  </svg>
)
