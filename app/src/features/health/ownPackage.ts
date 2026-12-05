/** Nokaru's own package (and its build variants): records it wrote are never read back as another app's. */
export const isOwnPackage = (origin: string) => origin === 'app.nokaru' || origin.startsWith('app.nokaru.');
