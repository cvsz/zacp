import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'ztemplate',
  description: 'Production-grade GitHub repository template with enterprise governance, security, and CI/CD baselines',
  lang: 'en-US',
  lastUpdated: true,
  cleanUrls: true,

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    ['meta', { name: 'theme-color', content: '#1a1a2e' }],
  ],

  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: 'Getting Started', link: '/getting-started' },
      { text: 'Architecture', link: '/architecture' },
      { text: 'Development', link: '/development' },
      { text: 'Release', link: '/release' },
      { text: 'Security', link: '/security' },
      { text: 'Governance', link: '/governance' },
    ],

    sidebar: {
      '/': [
        {
          text: 'Introduction',
          items: [
            { text: 'Overview', link: '/overview' },
            { text: 'Getting Started', link: '/getting-started' },
            { text: 'Project Profiles', link: '/profiles' },
          ],
        },
        {
          text: 'Architecture & Operations',
          items: [
            { text: 'Architecture', link: '/architecture' },
            { text: 'Development', link: '/development' },
            { text: 'Release', link: '/release' },
            { text: 'Cloudflare/DNS', link: '/cloudflare-terraform' },
          ],
        },
        {
          text: 'Security & Governance',
          items: [
            { text: 'Security Policy', link: '/security' },
            { text: 'Governance', link: '/governance' },
            { text: 'Contributing', link: '/contributing' },
            { text: 'Code of Conduct', link: '/code-of-conduct' },
          ],
        },
        {
          text: 'Guides',
          items: [
            { text: 'Repository Admin', link: '/guides/github-repository-admin' },
            { text: 'Production Readiness', link: '/guides/repository-production-readiness' },
            { text: 'Security Audit', link: '/guides/security-audit' },
            { text: 'Incident Response', link: '/guides/incident-response' },
            { text: 'CI Failure Modes', link: '/guides/ci-failure-modes' },
            { text: 'SaaS Release', link: '/guides/saas-release' },
            { text: 'Cost/Token Budget', link: '/guides/cost-token-budget' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'Implementation Checklist', link: '/reference/implementation-checklist' },
            { text: 'Roadmap', link: '/reference/roadmap' },
            { text: 'ADR Template', link: '/reference/adr-template' },
            { text: 'ZEAZ Framework', link: '/reference/zeaz-introduction' },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/cvsz/ztemplate' },
    ],

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2024-present ZEAZDEV COMPANY LIMITED',
    },

    search: {
      provider: 'local',
    },

    editLink: {
      pattern: 'https://github.com/cvsz/ztemplate/edit/main/docs-site/:path',
      text: 'Edit this page on GitHub',
    },
  },

  markdown: {
    theme: 'github-dark',
    lineNumbers: true,
  },

  sitemap: {
    hostname: 'https://cvsz.github.io/ztemplate',
  },
})