// Name pools of the recall bank and the recipes that compose person names.

/* ── Name pools (most frequent surnames and names, Cyrillic is the payload) ── */

export const MALE_SURNAMES: readonly string[] = [
  "Иванов",
  "Смирнов",
  "Кузнецов",
  "Попов",
  "Васильев",
  "Петров",
  "Соколов",
  "Михайлов",
  "Зорин",
  "Фёдоров",
  "Морозов",
  "Волков",
  "Алексеев",
  "Лебедев",
  "Семёнов",
  "Егоров",
  "Павлов",
  "Козлов",
  "Степанов",
  "Николаев",
  "Королёв",
  "Соловьёв",
];
export const FEMALE_SURNAMES: readonly string[] = [
  "Иванова",
  "Смирнова",
  "Кузнецова",
  "Попова",
  "Васильева",
  "Соколова",
];
export const SURNAMES: readonly string[] = [...MALE_SURNAMES, ...FEMALE_SURNAMES];
export const MALE_NAMES: readonly string[] = [
  "Александр",
  "Сергей",
  "Дмитрий",
  "Андрей",
  "Алексей",
  "Максим",
  "Иван",
  "Михаил",
  "Николай",
  "Артём",
  "Владимир",
  "Олег",
];
export const FEMALE_NAMES: readonly string[] = [
  "Анна",
  "Мария",
  "Елена",
  "Ольга",
  "Наталья",
  "Татьяна",
];
export const FIRST_NAMES: readonly string[] = [...MALE_NAMES, ...FEMALE_NAMES];
export const MALE_PATRONYMICS: readonly string[] = [
  "Александрович",
  "Сергеевич",
  "Дмитриевич",
  "Андреевич",
  "Алексеевич",
  "Иванович",
  "Михайлович",
  "Николаевич",
  "Петрович",
  "Владимирович",
];
const FEMALE_PATRONYMICS: readonly string[] = [
  "Александровна",
  "Сергеевна",
  "Дмитриевна",
  "Андреевна",
  "Ивановна",
];
export const PATRONYMICS: readonly string[] = [...MALE_PATRONYMICS, ...FEMALE_PATRONYMICS];
export const YO_SURNAMES = ["Фёдоров", "Семёнов", "Королёв", "Соловьёв"];
export const LATIN_NAMES = ["Ivan", "Maria", "Sergey", "Anna", "Dmitry", "Elena"];
export const LATIN_SURNAMES = ["Petrov", "Smirnova", "Ivanov", "Kuznetsova", "Popov"];

export const initial = (word: string): string => `${word.charAt(0)}.`;
