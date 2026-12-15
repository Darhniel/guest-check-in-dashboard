#!/bin/bash
#
# Manual fallback only. GitHub Actions deploys on every push to main; see
# DEPLOYMENT.md and .github/workflows/deploy.yml.
#
# Do not run this on the server while a workflow deploy is in progress.
# It deploys the checkout it is run from; it does not pull from GitHub.

set -euo pipefail

echo "Installing dependencies..."
npm ci

echo "Building the Next.js app..."
npm run build

echo "Restarting the Next.js server..."
pm2 restart "${PM2_APP:-guest-accreditation-dashboard}" --update-env
pm2 save

echo "Deployment complete."
