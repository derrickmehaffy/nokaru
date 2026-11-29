module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // drizzle's expo migrator imports the generated .sql files as strings;
    // Settings › Open-source licences imports THIRD_PARTY_NOTICES.md the same way.
    plugins: [['inline-import', { extensions: ['.sql', '.md'] }]],
  };
};
