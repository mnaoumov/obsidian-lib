/**
 * @file
 *
 * Checks that every component section of the setting components guide shows a screenshot of the component.
 */

const COMPONENT_HEADING_REG_EXP = /^## (?<name>\w+Component)\s*$/u;

/**
 * Finds the `## <Name>Component` sections of the setting components guide that show no `<Name>.png` screenshot.
 *
 * @param markdown - The guide's Markdown.
 * @returns The component names whose section has no screenshot, in guide order.
 */
export function findComponentSectionsWithoutImage(markdown: string): string[] {
  const missing: string[] = [];
  let componentName: null | string = null;
  let hasImage = false;

  function closeSection(): void {
    if (componentName !== null && !hasImage) {
      missing.push(componentName);
    }
  }

  for (const line of markdown.split(/\r?\n/u)) {
    if (line.startsWith('## ')) {
      closeSection();
      componentName = COMPONENT_HEADING_REG_EXP.exec(line)?.groups?.['name'] ?? null;
      hasImage = false;
      continue;
    }

    if (componentName !== null && line.includes(`](${getComponentImagePath(componentName)})`)) {
      hasImage = true;
    }
  }

  closeSection();
  return missing;
}

/**
 * The image path a component section of the setting components guide must show, relative to the guide.
 *
 * @param componentName - The component's class name, as its section heading spells it.
 * @returns The relative image path.
 */
export function getComponentImagePath(componentName: string): string {
  return `./images/setting-components/${componentName}.png`;
}

/**
 * Lists the component names the setting components guide has a section for.
 *
 * @param markdown - The guide's Markdown.
 * @returns The component names, in guide order.
 */
export function getComponentSectionNames(markdown: string): string[] {
  const names: string[] = [];
  for (const line of markdown.split(/\r?\n/u)) {
    const name = COMPONENT_HEADING_REG_EXP.exec(line)?.groups?.['name'];
    if (name !== undefined) {
      names.push(name);
    }
  }
  return names;
}
