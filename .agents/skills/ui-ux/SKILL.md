---
name: ui-ux
description: >-
  Apply UI/UX design principles, usability heuristics, information architecture,
  visual design, design systems, responsive mobile/web best practices, and
  accessibility (WCAG AA) guidelines when designing, reviewing, or building
  user interfaces and user flows.
---

# UI/UX Design & Engineering Skill

Use this skill whenever designing, reviewing, or implementing frontend interfaces, user flows, wireframes, prototypes, or design systems.

## 1. UI vs UX & Core Principles

- **UX (User Experience):** How it works — ease of use, flow, satisfaction (the skeleton & functionality).
- **UI (User Interface):** How it looks — buttons, icons, colours, typography (the skin & appearance).
- **Design Thinking Framework:** `Empathize → Define → Ideate → Prototype → Test` (human-centred problem solving).
- **User Needs vs Wants:** Design for **User Needs** (essential problems, e.g., quick checkout) first (#1), and **User Wants** (nice-to-have polish/animations) second (#2).

| Principle | Meaning | Example |
| :--- | :--- | :--- |
| **Clarity** | Easy to understand | Google homepage |
| **Consistency** | Uniform patterns | Uber's app layout |
| **Feedback** | System responds to actions | Button changes on hover |
| **Simplicity** | Low cognitive load | Medium's blog design |
| **Accessibility** | Works for all users | Netflix subtitles; WCAG guidelines |

---

## 2. User Research, Personas & Journey Mapping

- **Research Types:**
  - *Qualitative* (insights, motivations): interviews, observations, focus groups.
  - *Quantitative* (numbers, trends): surveys, analytics, task completion time.
  - *Generative* (explore problems): user interviews, field studies.
  - *Evaluative* (test solutions): usability testing, A/B testing.
- **User Personas:** Research-driven, specific, realistic (2–5 per project). Include goals, behaviours, pain points, devices. Avoid stereotypes, imaginary details, or too many personas.
- **User Journey Maps (G-S-A-T-P-O):** `Goal → Steps/Stages → Actions → Thoughts & Emotions → Pain Points → Opportunities`.
  - *Persona = WHO; Journey Map = HOW.*
- **Competitive Analysis:** Study competitors' strengths and weaknesses using SWOT.

---

## 3. Information Architecture (IA) & Nielsen's 10 Usability Heuristics

- **IA Sweet Spot:** `Users ↔ Context ↔ Content`.
- **4 IA Components:**
  1. **Organisation Systems:** How content is grouped (hierarchical, sequential, matrix, flat).
  2. **Labeling Systems:** Clear, familiar labels (e.g., "Lecture Slides" > "Resources").
  3. **Navigation Systems:** Global, local, breadcrumbs, footer.
  4. **Search Systems:** Relevant results, filters, autocomplete, typo tolerance.

### Nielsen's 10 Usability Heuristics (Checklist)

1. **Visibility of system status:** Always show progress/feedback (e.g., upload progress bar, loading states).
2. **Match between system and the real world:** Use familiar language ("Shopping Cart", not "Purchase Container").
3. **User control and freedom:** Provide clear Cancel / Undo / Back actions.
4. **Consistency and standards:** Keep button styles, terminology, and patterns uniform everywhere.
5. **Error prevention:** Disable invalid submit actions or validate early before errors occur.
6. **Recognition rather than recall:** Show recent items, labels, and options instead of forcing memory.
7. **Flexibility and efficiency of use:** Support shortcuts and accelerators for power users.
8. **Aesthetic and minimalist design:** Remove clutter; keep only what supports the user's goal.
9. **Help users recognise, diagnose, and recover from errors:** Clear, actionable messages (e.g., "Check your internet connection").
10. **Help and documentation:** Provide searchable help, FAQs, or contextual tooltips when needed.

---

## 4. Wireframing & Prototyping

| Artefact | Focus | Detail | Interactive? |
| :--- | :--- | :--- | :--- |
| **Wireframe** | Layout & structure | Low | No |
| **Mockup** | Visual design | High | No |
| **Prototype** | Interaction & behaviour | High | Yes |

- **Wireframing Rules:**
  - Answer: *"Where does everything go & how do users move?"*
  - Visual hierarchy order: `Size → Position → Spacing → Grouping`.
  - Fidelity levels: Low-Fidelity (quick sketches), Mid-Fidelity (clear layout, real labels, no final styling), High-Fidelity (detailed, accurate spacing). Avoid colours, images, and branding in early wireframes.
- **Prototyping:**
  - Purposes: `Explore interactions → Validate decisions → Communicate flow → Identify issues early`.
  - Prototype **key flows & high-risk features** — not every minor detail.
  - Common patterns: navigation tabs, modals, pagination, breadcrumbs.

---

## 5. Visual UI Design Principles

- **Elements of Visual Design:** `Line → Shape → Negative Space → Colour → Value → Texture`.
- **Core Principles:**
  - **Hierarchy:** Show importance (big bold headline > small body text).
  - **Progressive Disclosure:** Show only what is needed now (e.g., multi-step onboarding: 1 question per screen).
  - **Consistency:** Predictable patterns and uniform button/component styles.
  - **Contrast:** Emphasise key actions and info (e.g., red Delete button vs gray Cancel button).
  - **Proximity:** Group related items together (e.g., Play/Pause/Stop together; Quit separate).
  - **Alignment:** Order and professionalism via consistent grid alignment.
  - **Gestalt:** Users perceive the whole before individual parts.
  - **Balance / Scale / Dominance:** Control visual weight and focal points (e.g., hero section).

---

## 6. Design Systems & Microinteractions

- **Design System:** Reusable components + guidelines + design tokens (e.g., Material Design, Apple HIG, IBM Carbon, Fluent).
- **Design Tokens:** Reusable values such as `--color-primary: #0055FF` and `--spacing-unit: 8px`.
- **Component States (always implement all relevant states):**
  `Default → Hover → Active → Disabled → Error` (plus Focus/Loading where applicable).
- **Microinteractions:**
  - Anatomy: `Trigger → Rules → Feedback → Loops`.
  - Must be quick, consistent, meaningful, and performance-friendly.
  - Avoid excessive or distracting animations.

---

## 7. Mobile, Web & Accessibility Best Practices

### Mobile vs Web

| Aspect | Mobile | Web |
| :--- | :--- | :--- |
| **Screen** | Small | Large |
| **Input** | Touch | Mouse + keyboard |
| **Context** | On-the-go | Focused |
| **Navigation** | Simplified; bottom nav | Menus / sidebars |

- **Mobile:** Prioritise content, **44×44pt+ touch targets**, thumb-friendly placement, reduce typing.
- **Web:** Clear menus, search, keyboard shortcuts, effective multi-column layouts.
- **Responsive Design:** Flexible layouts + fluid grids + adaptive images + media queries.
  - **Breakpoints:** Mobile `<768px` · Tablet `768–1024px` · Desktop `>1024px`.
  - **Mobile-First:** Design smallest screen first, then progressively enhance for larger screens.

### Accessibility (WCAG AA)

- Minimum **4.5:1 colour contrast** for normal text (and maintain contrast in Dark Mode).
- Readable font sizes and clear visual hierarchy.
- Full **keyboard navigation** and visible focus indicators.
- **Screen-reader support** (semantic HTML, ARIA labels, alt text).
- Remember the **Curb-cut effect:** accessibility improvements help everyone, not just users with disabilities.
- **Avoid Dark Patterns:** never use hidden costs, deceptive buttons, or manipulative flows.

---

## 8. Usability Testing, Collaboration & Trends

- **Usable System = LEES:** **L**earnable · **E**fficient · **E**rror-tolerant · **S**atisfying.
- **5 Evaluation Methods:** Usability Testing (real users), Heuristic Evaluation (experts), Surveys, A/B Testing, Analytics.
- **Usability Metrics (STUEN):** **S**uccess rate · **T**ime on task · **E**rror rate · **E**ase/satisfaction (U) · **N**umber of clicks.
- **Testing Process:** `Define → Recruit → Prepare Tasks → Conduct → Analyse → Report → Iterate`.
- **Collaboration & Handoff:**
  - Roles: Designers, Developers, PMs, QA, Stakeholders.
  - Handoff includes: screens, components, colours, spacing, typography, assets, interactions.
  - Workflows: Agile (`Plan → Design → Develop → Test → Deploy → Review`) and Lean UX (`Define → Design → Validate → repeat fast`).
- **Key Trends to Keep in Mind:** AI & Personalisation, Conversational UI, Minimalism & Dark Mode (with proper contrast), purposeful Microinteractions, Inclusive Design, Multi-Device consistency.
