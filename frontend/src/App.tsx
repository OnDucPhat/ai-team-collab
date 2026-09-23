import conversationContext from './assets/landing/conversation-context.webp'
import kanbanBoard from './assets/landing/kanban-board.webp'
import taskReview from './assets/landing/task-review.webp'
import workspaceOverview from './assets/landing/workspace-overview.webp'

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <a className={`brand${compact ? ' brand--compact' : ''}`} href="#top" aria-label="6Agents home">
      <span className="brand-mark" aria-hidden="true"><span /></span>
      <span>6Agents</span>
    </a>
  )
}

const features = [
  {
    eyebrow: 'Shared context',
    title: 'Keep every decision in context.',
    body: 'Chat in organized channels, share files, and keep your team aligned. AI captures the key points so nothing important gets lost.',
    image: conversationContext,
    alt: '6Agents sprint planning channel with a conversation summary, key decisions, and shared files',
  },
  {
    eyebrow: 'Human in the loop',
    title: 'Turn messages into reviewed tasks.',
    body: 'AI finds action items. You review and confirm them before they are added to your board, so your team stays in control.',
    image: taskReview,
    alt: '6Agents task review flow with AI suggestions and human confirmation',
  },
  {
    eyebrow: 'Visible momentum',
    title: 'See the work move forward.',
    body: 'Every confirmed task goes into a channel-linked Kanban board, so progress stays connected to the conversation that started it.',
    image: kanbanBoard,
    alt: '6Agents sprint planning Kanban board with to do, in progress, and done columns',
  },
]

function App() {
  return (
    <div className="site-shell" id="top">
      <header className="site-header">
        <Brand />
        <nav className="primary-nav" aria-label="Primary navigation">
          <a href="#product">Product</a>
          <a href="#teams">For teams</a>
          <a href="#sign-in">Sign in</a>
          <button className="button button--dark button--small" type="button">Create workspace</button>
        </nav>
      </header>

      <main>
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <span className="brand-mark brand-mark--solo" aria-hidden="true"><span /></span>
            <h1 id="page-title">Your team, moving as one.</h1>
            <p>Chat, decide, and turn the next step into action with AI.</p>
            <button className="button button--primary" type="button">Create workspace</button>
          </div>
          <div className="hero-stage">
            <div className="hero-art" aria-hidden="true">
              <span className="ribbon ribbon--left" />
              <span className="ribbon ribbon--right" />
            </div>
            <figure className="product-shot product-shot--hero">
              <img
                src={workspaceOverview}
                alt="6Agents workspace in a browser with team chat and AI suggested tasks"
                width="1586"
                height="992"
                fetchPriority="high"
              />
            </figure>
          </div>
        </section>

        <section className="product" id="product" aria-labelledby="product-title">
          <div className="section-intro">
            <p className="eyebrow">One connected workflow</p>
            <h2 id="product-title">From conversation to completion.</h2>
          </div>
          <div className="feature-list">
            {features.map((feature, index) => (
              <article className={`feature feature--${index + 1}`} key={feature.title}>
                <div className="feature-copy">
                  <p className="eyebrow">{feature.eyebrow}</p>
                  <h3>{feature.title}</h3>
                  <p>{feature.body}</p>
                </div>
                <figure className="product-shot feature-shot">
                  <img
                    src={feature.image}
                    alt={feature.alt}
                    width="1536"
                    height="1024"
                  />
                </figure>
              </article>
            ))}
          </div>
        </section>

        <section className="team-cta" id="teams" aria-labelledby="team-title">
          <div className="team-cta__ribbons" aria-hidden="true"><span /><span /></div>
          <div className="team-cta__content">
            <p className="eyebrow">Make the next step clear</p>
            <h2 id="team-title">Bring your team into one workspace.</h2>
            <button className="button button--primary" type="button">Create workspace</button>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <Brand compact />
        <nav aria-label="Footer navigation">
          <a href="#product">Product</a>
          <a href="#teams">For teams</a>
          <a id="sign-in" href="#top">Sign in</a>
        </nav>
        <button className="button button--dark button--small" type="button">Create workspace</button>
      </footer>
    </div>
  )
}

export default App
