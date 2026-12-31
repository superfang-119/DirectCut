interface MediaArtworkProps {
  variant?: 'city' | 'forest' | 'portrait' | 'coast' | 'studio' | 'night'
  className?: string
}

export function MediaArtwork({ variant = 'city', className = '' }: MediaArtworkProps) {
  const palette = {
    city: ['#283139', '#e78355', '#bdcec9'],
    forest: ['#23382f', '#879b70', '#d3b988'],
    portrait: ['#463832', '#d8a080', '#e5d0b9'],
    coast: ['#254553', '#6f9ea2', '#edc685'],
    studio: ['#39323c', '#ad776a', '#dbc1a2'],
    night: ['#171d29', '#bd6c52', '#8094a4'],
  }[variant]
  return (
    <svg className={className} viewBox="0 0 320 180" role="img" aria-label={`${variant} 演示画面`} preserveAspectRatio="xMidYMid slice">
      <rect width="320" height="180" fill={palette[0]} />
      <circle cx="244" cy="48" r="25" fill={palette[1]} opacity=".9" />
      <path d="M0 126L70 64l44 39 50-56 74 72 34-35 48 46v50H0z" fill={palette[2]} opacity=".3" />
      <path d="M0 145l66-43 54 27 48-35 74 38 78-26v74H0z" fill={palette[1]} opacity=".42" />
      <path d="M0 153c60-18 102 15 160-2s100-4 160-17v46H0z" fill={palette[0]} opacity=".8" />
      <g fill={palette[2]} opacity=".8">
        <rect x="32" y="105" width="8" height="34" /><rect x="46" y="89" width="12" height="50" /><rect x="64" y="112" width="9" height="27" />
      </g>
      <path d="M20 24h38M20 30h22" stroke={palette[2]} strokeWidth="2" opacity=".55" />
    </svg>
  )
}
