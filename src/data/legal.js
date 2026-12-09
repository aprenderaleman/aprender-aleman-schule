// Datos del titular, tal como figuran en aprender-aleman.de. Schule es un
// producto de Aprender-Aleman.de, un servicio de Linguify Global LLC.
export const legal = {
  siteName: 'Aprender-Aleman.de',
  domain: 'aprender-aleman.de',
  siteUrl: 'https://aprender-aleman.de',
  contactUrl: 'https://aprender-aleman.de/contacto',
  companyName: 'Linguify Global LLC',
  companyType: 'Limited Liability Company',
  companyJurisdiction: 'Wyoming, USA',
  companyRegistry: 'Wyoming Secretary of State',
  companyEntityId: '2026-001921415',
  street: '30 N Gould St Ste R',
  postalCity: 'Sheridan, WY 82801',
  country: 'United States of America',
  representedBy: 'Gelfis Horn',
  representedByRole: 'Managing Member',
  phone: '+49 152 53409644',
}

export function formatEffectiveDateEs(iso) {
  const [y, m, d] = iso.split('-').map(n => parseInt(n, 10))
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  if (!y || !m || !d) return iso
  return `${d} de ${months[m - 1]} de ${y}`
}

// Opiniones reales de alumnos de la academia Aprender-Aleman.de, tomadas de
// aprender-aleman.de. Hablan de sus clases en la academia, no de Schule: así
// se presentan en la portada.
export const ACADEMY_REVIEWS = [
  {
    name: 'Francisco', rating: 5,
    quote: 'Antes, salir a hacer un trámite era un gran reto. Fue una sorpresa encontrar un curso en mi idioma que se ajustara a mi presupuesto — a día de hoy me desenvuelvo solo en Alemania. El esfuerzo vale la pena.',
  },
  {
    name: 'María Elena', rating: 5,
    quote: 'Mi experiencia en la academia ha sido muy positiva. Durante este tiempo aprendí mucho y me sentí muy cómoda con mi profesor Jonathan, quien tiene mucha paciencia, explica muy bien y hace que aprender alemán sea más fácil y entretenido. A quienes están pensando en inscribirse, les diría que no lo duden. ¡Anímense! Es una muy buena oportunidad para aprender, avanzar y ganar confianza con el idioma. Estoy muy agradecida por la experiencia.',
  },
  {
    name: 'Sandra Arroyo Brenes', rating: 5,
    quote: 'Me ha gustado muchísimo, le considero una persona muy profesional y con una gran experiencia. Lo aclara todo genial y está enfocado al 100 al dar las clases. Si pudiese darle una nota, sería un 10 de 10 😊',
  },
  {
    name: 'Jeaneth Vega Becerra', rating: 5,
    quote: 'Es súper profesional y también muy comprensiva con las situaciones que a veces suceden en la vida.',
  },
  {
    name: 'María Eugenia', rating: 5,
    quote: 'Escucha mis dudas. Da confianza para hablar. Tiene buena estrategia para enseñar.',
  },
  {
    name: 'Alejandra Lava', rating: 5,
    quote: 'Me da muchos ejercicios para practicar.',
  },
]
