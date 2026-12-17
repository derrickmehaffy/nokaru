import { Link } from '@tanstack/react-router';

/** The food area's own tabs: the log, My usuals, My foods, and Recipes (another area). */
export function FoodNav({ myFoodsOn }: { myFoodsOn: boolean }) {
  const tabs: { to: string; label: string }[] = [
    { to: '/food', label: 'Food log' },
    { to: '/food/usuals', label: 'My usuals' },
    ...(myFoodsOn ? [{ to: '/food/foods', label: 'My foods' }] : []),
    { to: '/recipes', label: 'Recipes' },
  ];
  return (
    <nav className="food-nav" aria-label="Food">
      <ul>
        {tabs.map((t) => (
          <li key={t.to}>
            <Link to={t.to} activeOptions={{ exact: true, includeSearch: false }} className="food-nav-link">
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
