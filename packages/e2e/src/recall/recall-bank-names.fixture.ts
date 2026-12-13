// Name pools of the recall bank and the recipes that compose person names.

/* ── Name pools (most frequent surnames and names, Cyrillic is the payload) ── */

export const SURNAMES: readonly string[] = [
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
  "Иванова",
  "Смирнова",
  "Кузнецова",
  "Попова",
  "Васильева",
  "Соколова",
];
export const FIRST_NAMES: readonly string[] = [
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
  "Анна",
  "Мария",
  "Елена",
  "Ольга",
  "Наталья",
  "Татьяна",
];
export const PATRONYMICS: readonly string[] = [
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
  "Александровна",
  "Сергеевна",
  "Дмитриевна",
  "Андреевна",
  "Ивановна",
];
export const MALE_SURNAMES = SURNAMES.slice(0, 22);
export const MALE_NAMES = FIRST_NAMES.slice(0, 12);
export const MALE_PATRONYMICS = PATRONYMICS.slice(0, 10);
export const YO_SURNAMES = ["Фёдоров", "Семёнов", "Королёв", "Соловьёв"];
export const FEMALE_SURNAMES = SURNAMES.slice(22);
export const FEMALE_NAMES = FIRST_NAMES.slice(12);
export const LATIN_NAMES = [
  "Ivan",
  "Maria",
  "Sergey",
  "Anna",
  "Dmitry",
  "Elena",
];
export const LATIN_SURNAMES = [
  "Petrov",
  "Smirnova",
  "Ivanov",
  "Kuznetsova",
  "Popov",
];

export const initial = (word: string): string => `${word.charAt(0)}.`;
