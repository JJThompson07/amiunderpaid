<template>
  <!-- The consumer account pages' wide container over a soft tint (openspec account-layout). The
       tint lives here, not in the layout, so no other page gets it. pt-24 clears the fixed header. -->
  <div class="flex-1 bg-secondary-100/60" data-testid="account-page-shell">
    <section class="max-w-6xl px-4 pt-24 pb-12 mx-auto space-y-6 md:px-8">
      <slot />
    </section>
  </div>
</template>
