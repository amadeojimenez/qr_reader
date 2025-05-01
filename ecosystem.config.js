module.exports = {
    apps: [
        {
            name: 'app',
            script: 'server/index.js',
            env: {
                NODE_ENV: 'production',
            },
            max_memory_restart: '800M',
            min_uptime: 5000,
            max_restarts: 3
        },
    ],
};
