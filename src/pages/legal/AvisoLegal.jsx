// Texto legal de Aprender-Aleman.de (aprender-aleman.de/aviso-legal), que cubre también
// schule.aprender-aleman.de. Generado a partir de esa página: si allí cambia,
// hay que volver a generarlo.
import React from 'react'
import LegalShell, { Section, Container } from './LegalShell'
import { legal, formatEffectiveDateEs } from '../../data/legal'

export default function AvisoLegal() {
  const l = legal;
  return (
    <LegalShell title="Aviso legal" source="https://aprender-aleman.de/aviso-legal">
      <Section tone="navy">
        <Container>
          <div className="mx-auto max-w-3xl text-center">
            <span className="text-xs font-bold uppercase tracking-widest text-orange-400">Legal</span>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-white md:text-[56px]">
              Aviso legal
            </h1>
          </div>
        </Container>
      </Section>

      <Section tone="muted">
        <Container>
          <article className="mx-auto max-w-3xl text-gray-700 dark:text-gray-300">
            <section className="mt-2">
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                Titular del sitio
              </h2>
              <p className="mt-4 text-base leading-relaxed">
                Aprender-Aleman.de (incluidos los subdominios
                b2c.aprender-aleman.de, schule.aprender-aleman.de y
                hans.aprender-aleman.de) es un servicio de:
              </p>
              <div className="mt-4 space-y-1 text-base">
                <p className="font-semibold">{l.companyName}</p>
                <p>{l.street}</p>
                <p>{l.postalCity}</p>
                <p>Estados Unidos de América</p>
              </div>
              <p className="mt-4 text-base leading-relaxed">
                Sociedad de responsabilidad limitada ({l.companyType})
                constituida conforme a las leyes del Estado de Wyoming.
                Registro: {l.companyRegistry}. Número de registro (Entity ID):{" "}
                {l.companyEntityId}.
              </p>
              <p className="mt-2 text-base leading-relaxed">
                Representada por: {l.representedBy} ({l.representedByRole}).
              </p>
            </section>

            <section className="mt-10">
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                Contacto
              </h2>
              <div className="mt-4 space-y-1 text-base">
                <p>
                  Contacto:{" "}
                  <a
                    href={legal.contactUrl}
                    className="text-gray-900 dark:text-white underline"
                  >
                    formulario de contacto
                  </a>
                </p>
                <p>Teléfono / WhatsApp: {l.phone}</p>
                <p>
                  Web:{" "}
                  <a
                    href={`https://${legal.domain}`}
                    className="text-gray-900 dark:text-white underline"
                  >
                    https://{legal.domain}
                  </a>
                </p>
              </div>
            </section>

            <section className="mt-10">
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                Responsable de contenidos
              </h2>
              <p className="mt-4 text-base leading-relaxed">
                {l.representedBy}, c/o {l.companyName}, {l.street},{" "}
                {l.postalCity}, EE. UU.
              </p>
            </section>

            <section className="mt-10">
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                Mediación de consumo
              </h2>
              <p className="mt-4 text-base leading-relaxed">
                No estamos dispuestos ni obligados a participar en
                procedimientos de resolución de conflictos ante una junta
                arbitral de consumo.
              </p>
            </section>

            <section className="mt-10">
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                Exención de responsabilidad
              </h2>

              <h3 className="mt-6 text-xl font-semibold text-gray-900 dark:text-white">
                Responsabilidad sobre los contenidos
              </h3>
              <p className="mt-3 text-base leading-relaxed">
                Como prestador de servicios somos responsables de los contenidos
                propios de estas páginas conforme a las leyes generales. No
                estamos obligados a supervisar información ajena transmitida o
                almacenada ni a investigar circunstancias que indiquen
                actividad ilegal. Las obligaciones de retirar o bloquear el uso
                de información según las leyes generales no se ven afectadas;
                una responsabilidad al respecto solo es posible desde el
                momento en que se conozca una infracción concreta. Al tener
                conocimiento de infracciones, retiraremos esos contenidos
                inmediatamente.
              </p>
              <p className="mt-3 text-base leading-relaxed">
                Los contenidos de nuestras páginas se han elaborado con el
                máximo cuidado. No podemos, sin embargo, garantizar su
                exactitud, integridad ni actualidad.
              </p>

              <h3 className="mt-6 text-xl font-semibold text-gray-900 dark:text-white">
                Responsabilidad sobre enlaces
              </h3>
              <p className="mt-3 text-base leading-relaxed">
                Nuestra oferta incluye enlaces a sitios externos de terceros
                sobre cuyos contenidos no tenemos influencia. Del contenido de
                las páginas enlazadas es siempre responsable el respectivo
                proveedor o titular. Las páginas enlazadas fueron revisadas en
                el momento de la colocación del enlace; un control permanente
                no es razonable sin indicios concretos de una infracción. Al
                tener conocimiento de infracciones, retiraremos tales enlaces
                inmediatamente.
              </p>

              <h3 className="mt-6 text-xl font-semibold text-gray-900 dark:text-white">
                Derechos de autor
              </h3>
              <p className="mt-3 text-base leading-relaxed">
                Los contenidos y obras creados por el titular en estas páginas
                están protegidos por el derecho de autor aplicable. La
                reproducción, edición, distribución y cualquier tipo de
                explotación fuera de los límites del derecho de autor requieren
                la autorización escrita del titular. Las descargas y copias
                solo están permitidas para uso privado y no comercial. Cuando
                los contenidos no hayan sido creados por el titular, se
                respetan los derechos de autor de terceros. Si detecta una
                infracción, le rogamos nos lo indique; retiraremos tales
                contenidos inmediatamente.
              </p>
            </section>
          </article>
        </Container>
      </Section>
    </LegalShell>
  );
}
