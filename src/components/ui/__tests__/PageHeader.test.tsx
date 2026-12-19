import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Server as ServerIcon } from 'lucide-react';
import { PageHeader } from '../PageHeader';

describe('PageHeader responsive layout regression (ASM-006)', () => {
    it('does not apply vertical flex-basis below xl so narrow layouts avoid a ~490px header gap', () => {
        const html = renderToStaticMarkup(
            <PageHeader
                icon={ServerIcon}
                engine="ASA"
                title="Gestion des serveurs"
                subtitle="Déployez, configurez et gérez vos serveurs ARK"
                meta={<span>Dernière build publique : 12345678</span>}
                actions={<button type="button">Créer un serveur</button>}
            />
        );

        expect(html).toContain('flex-col');
        expect(html).toContain('basis-auto');
        expect(html).toContain('xl:basis-[420px]');
        expect(html).not.toMatch(/(?<!xl:)basis-\[420px\]/);
        expect(html).toContain('w-full');
        expect(html).toContain('Gestion des serveurs');
        expect(html).toContain('Déployez, configurez et gérez vos serveurs ARK');
        expect(html).toContain('Dernière build publique : 12345678');
        expect(html).toContain('Créer un serveur');
    });
});
