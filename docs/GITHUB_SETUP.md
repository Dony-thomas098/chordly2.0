# GitHub Repository & Branch Protection Setup

Complete these steps when connecting `f:\chordly2.0` to GitHub:

1. **Initialize git and push to GitHub**
   ```powershell
   git init
   git add .
   git commit -m "chore: initial production-ready Chordly 2.0 baseline"
   git branch -M main
   git remote add origin <your-github-repo-url>
   git push -u origin main
   ```

2. **Enable Branch Protection on `main` (Block Merges on Failure)**
   - Open your GitHub repository → **Settings → Branches → Add branch protection rule** (or **Rulesets**).
   - Branch name pattern: `main`
   - Enable **Require a pull request before merging**.
   - Enable **Require status checks to pass before merging**.
   - Enable **Require branches to be up to date before merging**.
   - Under **Status checks that are required**, search for and select:
     - **`Typecheck, Lint & Test`** (the `quality` job from `.github/workflows/ci.yml`)
   - Save changes.
