import { ACTIVE_SPORTS, isDashboardSport } from '../sportsRegistry'

export default function Header({
  sport,
  setSport,
  compactMode,
  toggleCompact,
  nightShift,
}) {
  const showCompactBtn = !isDashboardSport(sport) || compactMode

  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="header-left">
          <a href="/" className="logo">
            <img
              src={nightShift ? '/darklogo.png' : '/logo.png'}
              alt="blowrout — Mathematical Sports Predictions"
              className="logo-img desktop-logo"
            />
            <img
              src="/favicon_glow.png"
              alt="blowrout — Mathematical Sports Predictions"
              className="logo-img mobile-logo"
            />
          </a>

          {/* Sport Toggle */}
          <div className="sport-toggle" role="tablist" aria-label="Sports">
            {ACTIVE_SPORTS.map(s => (
              <button
                key={s.id}
                className={`sport-btn ${sport === s.id ? 'active' : ''}`}
                onClick={() => setSport(s.id)}
              >
                {s.icon} {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="header-right">
          {showCompactBtn && (
            <button className={`header-badge compact-header-btn ${compactMode ? 'active' : ''}`} onClick={toggleCompact}>
              COMPACT
            </button>
          )}
        </div>
      </div>
    </header>
  )
}