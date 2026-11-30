# Backend API image.  Build: docker build -t followup-backend ./backend
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Dependencies first, so they are cached between builds that only change code
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Backups are written here (mount a volume on it); the app runs as the unprivileged "node" user
RUN mkdir -p /app/backups && chown -R node:node /app/backups
USER node

EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
