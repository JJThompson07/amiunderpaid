<template>
  <div class="space-y-5" data-testid="cv-read-result">
    <h2 class="text-xl font-black text-slate-900">{{ $t('account.cv.result.title') }}</h2>
    <p
      class="p-4 text-sm font-semibold border rounded-2xl border-amber-200 bg-amber-50 text-amber-900"
      data-testid="cv-read-check">
      {{ $t('account.cv.result.check') }}
    </p>

    <section v-if="cv.summary">
      <h3 class="mb-1 text-sm font-bold text-slate-800">{{ $t('account.cv.result.summary') }}</h3>
      <p class="text-sm text-slate-700">{{ show(cv.summary) }}</p>
    </section>

    <section data-testid="cv-result-roles">
      <h3 class="mb-2 text-sm font-bold text-slate-800">{{ $t('account.cv.result.roles') }}</h3>
      <p v-if="!cv.roles.length" class="text-sm text-slate-500">
        {{ $t('account.cv.result.none') }}
      </p>
      <ol class="space-y-3">
        <li
          v-for="(role, index) in cv.roles"
          :key="index"
          class="p-3 border rounded-xl border-slate-200">
          <p class="text-sm font-bold text-slate-900">{{ show(role.title) }}</p>
          <p class="text-xs text-slate-600">
            {{ role.employer ? show(role.employer) : $t('account.cv.result.no-employer') }}
            · {{ dates(role.start, role.end) }}
            <template v-if="role.partTime"> · {{ $t('account.cv.result.part-time') }}</template>
          </p>
          <ul
            v-if="role.responsibilities.length || role.achievements.length"
            class="mt-2 text-xs list-disc list-inside text-slate-700">
            <li v-for="(line, at) in role.responsibilities" :key="`r${at}`">{{ show(line) }}</li>
            <li v-for="(line, at) in role.achievements" :key="`a${at}`">{{ show(line) }}</li>
          </ul>
        </li>
      </ol>
    </section>

    <section v-if="cv.careerBreaks.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">
        {{ $t('account.cv.result.career-breaks') }}
      </h3>
      <ul class="text-sm text-slate-700">
        <li v-for="(gap, index) in cv.careerBreaks" :key="index">
          {{ dates(gap.start, gap.end) }}
        </li>
      </ul>
    </section>

    <section v-if="cv.skills.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">{{ $t('account.cv.result.skills') }}</h3>
      <ul class="flex flex-wrap gap-2">
        <li
          v-for="(skill, index) in cv.skills"
          :key="index"
          class="px-2 py-1 text-xs font-semibold rounded-full bg-slate-100 text-slate-700">
          {{ show(skill) }}
        </li>
      </ul>
    </section>

    <section v-if="cv.education.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">{{ $t('account.cv.result.education') }}</h3>
      <ul class="space-y-1 text-sm text-slate-700">
        <li v-for="(course, index) in cv.education" :key="index">
          {{ show(course.title) }}
          <template v-if="course.institution">, {{ show(course.institution) }}</template>
          <template v-if="course.grade"> ({{ course.grade }})</template>
          <template v-if="course.endYear"> · {{ course.endYear }}</template>
          <template v-if="course.status === 'in_progress'">
            · {{ $t('account.cv.result.in-progress') }}
          </template>
        </li>
      </ul>
    </section>

    <section v-if="cv.certifications.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">
        {{ $t('account.cv.result.certifications') }}
      </h3>
      <ul class="space-y-1 text-sm text-slate-700">
        <li v-for="(certificate, index) in cv.certifications" :key="index">
          {{ show(certificate.name) }} ·
          {{ $t(`account.cv.result.certification-status.${certificate.status}`) }}
        </li>
      </ul>
    </section>

    <section v-if="cv.projects.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">{{ $t('account.cv.result.projects') }}</h3>
      <ul class="space-y-1 text-sm text-slate-700">
        <li v-for="(project, index) in cv.projects" :key="index">
          {{ show(project.title) }}
          <template v-if="project.kind === 'volunteering'">
            ({{ $t('account.cv.result.volunteering') }})
          </template>
          <template v-if="project.description"> · {{ show(project.description) }}</template>
        </li>
      </ul>
    </section>

    <section v-if="cv.languages.length">
      <h3 class="mb-1 text-sm font-bold text-slate-800">{{ $t('account.cv.result.languages') }}</h3>
      <ul class="text-sm text-slate-700">
        <li v-for="(language, index) in cv.languages" :key="index">
          {{ language.language }}<template v-if="language.level"> ({{ language.level }})</template>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
// What the AI read from the CV (openspec cv-ai-reading), shown for checking only: the editable
// confirm form arrives in 3a. Employer names are already restored by the server.
import type { PropType } from 'vue';
import type { CvReadData } from '~~/shared/utils/cvRead';

const props = defineProps({
  cv: {
    type: Object as PropType<CvReadData>,
    required: true
  },
  /** Shown in place of [Candidate]; the AI never sees the real name or the display name. */
  displayName: {
    type: String,
    default: ''
  }
});

const { t } = useI18n();

const show = (text: string): string =>
  // a function, so a $ in the name is never read as a replacement pattern
  props.displayName ? text.replaceAll('[Candidate]', () => props.displayName) : text;

const date = (value: string | null): string =>
  value === null
    ? t('account.cv.result.unknown-date')
    : value === 'present'
      ? t('account.cv.result.present')
      : value;

const dates = (start: string | null, end: string | null): string => `${date(start)} – ${date(end)}`;
</script>
