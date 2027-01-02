<template>
  <div class="space-y-6" data-testid="cv-profile-form">
    <!-- hero: what this is, and the Read / Edit switch -->
    <div
      class="relative flex flex-col gap-5 p-6 overflow-hidden text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between">
      <span
        aria-hidden="true"
        class="absolute w-64 h-64 rounded-full -right-12 -top-20 bg-white/10" />
      <span
        aria-hidden="true"
        class="absolute w-40 h-40 rounded-full right-36 -bottom-20 bg-white/5" />
      <div class="relative max-w-xl">
        <span
          v-if="eyebrow"
          class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold tracking-wide uppercase rounded-full bg-white/15 text-primary-50"
          data-testid="cv-profile-eyebrow">
          <SparklesIcon class="w-3.5 h-3.5" />{{ eyebrow }}
        </span>
        <h1
          class="mt-3 text-2xl font-black tracking-tight md:text-3xl"
          data-testid="cv-profile-title">
          {{ heading }}
        </h1>
        <p class="mt-1.5 text-sm text-primary-100">{{ intro }}</p>
      </div>
      <button
        type="button"
        class="relative inline-flex items-center self-start gap-2 px-4 py-2.5 text-sm font-black shadow-md rounded-xl min-[900px]:self-auto"
        :class="
          editing
            ? 'bg-primary-900 text-white hover:bg-primary-950'
            : 'bg-white text-primary-800 hover:bg-primary-50'
        "
        :aria-pressed="editing"
        data-testid="cv-profile-edit-toggle"
        @click="editing = !editing">
        <component :is="editing ? EyeIcon : PencilIcon" class="w-4 h-4" />
        {{
          editing ? $t('account.cv-profile.done-editing') : $t('account.cv-profile.edit-details')
        }}
      </button>
    </div>

    <nav
      :aria-label="$t('account.cv-profile.sections-label')"
      class="flex gap-2 pb-1 overflow-x-auto text-xs font-bold">
      <a
        v-for="section in SECTIONS"
        :key="section.id"
        :href="`#${section.id}`"
        class="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border shadow-sm rounded-xl border-slate-200 text-slate-700 hover:border-primary-400 hover:text-primary-700 shrink-0">
        <component :is="section.icon" class="w-3.5 h-3.5 text-primary-600" />
        {{ $t(`account.cv-profile.sections.${section.key}`) }}
      </a>
    </nav>

    <!-- saving is the step that scores the CV: said up here too, so nobody has to scroll to find it -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-white border shadow-sm rounded-2xl border-primary-200"
      data-testid="cv-profile-top-save">
      <div class="min-w-0">
        <p class="text-sm font-semibold text-slate-700">
          {{ $t('account.cv-profile.save.top-prompt') }}
        </p>
        <p
          v-if="saveError"
          role="alert"
          class="mt-1 text-xs font-semibold text-red-600"
          data-testid="cv-profile-save-top-error">
          {{ saveError }}
        </p>
      </div>
      <button
        type="button"
        class="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-white shadow-md rounded-xl bg-linear-to-r from-primary-600 to-secondary-600 hover:from-primary-700 hover:to-secondary-700 disabled:opacity-60 shrink-0"
        :class="{ 'cursor-wait': saving }"
        :disabled="saving"
        :aria-busy="saving || undefined"
        data-testid="cv-profile-save-top"
        @click="saveFromTop">
        <LoaderCircleIcon
          v-if="saving"
          class="w-4 h-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true" />
        <CheckIcon v-else class="w-4 h-4" aria-hidden="true" />
        {{ saving ? $t('account.cv-profile.save.scoring') : $t('account.cv-profile.save.submit') }}
      </button>
    </div>

    <div
      v-if="editing"
      class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-2 rounded-2xl border-primary-300 bg-primary-50"
      data-testid="cv-profile-editing-banner">
      <p class="flex items-center gap-2 text-xs font-bold text-primary-900">
        <PencilIcon class="w-4 h-4 text-primary-700" />{{ $t('account.cv-profile.editing-banner') }}
      </p>
      <button
        type="button"
        class="px-3.5 py-1.5 text-xs font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
        @click="editing = false">
        {{ $t('account.cv-profile.done-editing') }}
      </button>
    </div>

    <slot name="banner" />

    <div class="grid items-start gap-8 min-[900px]:grid-cols-3">
      <div class="min-w-0 space-y-8 min-[900px]:col-span-2">
        <div
          v-if="manual"
          class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-2xl border-primary-200 bg-linear-to-r from-primary-50 to-white"
          data-testid="cv-profile-manual-bar">
          <p class="flex items-center gap-3 text-xs font-medium text-slate-700">
            <span
              class="grid w-8 h-8 text-white rounded-xl place-items-center bg-primary-600 shrink-0">
              <InfoIcon class="w-4 h-4" />
            </span>
            {{ $t('account.cv-profile.manual-bar') }}
          </p>
          <NuxtLink
            to="/account/cv"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 shrink-0">
            <UploadIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.upload-instead') }}
          </NuxtLink>
        </div>

        <!-- 1. summary -->
        <section id="cv-profile-summary" :class="sectionClass" data-testid="cv-profile-summary">
          <div :class="sectionHeadClass">
            <AccountCvProfileSectionHeading
              :icon="UserIcon"
              tone="primary"
              :title="$t('account.cv-profile.sections.summary')"
              :body="$t('account.cv-profile.summary.body')" />
            <button
              v-if="!editing && !summaryOpen && !form.summary.trim()"
              type="button"
              :class="addButtonClass"
              data-testid="cv-profile-summary-add"
              @click="summaryOpen = true">
              <PlusIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.summary.add') }}
            </button>
          </div>
          <div class="mt-5">
            <textarea
              v-if="editing || summaryOpen"
              v-model="form.summary"
              rows="3"
              :maxlength="CV_PROFILE_TEXT_LIMITS.summary"
              :aria-label="$t('account.cv-profile.sections.summary')"
              :placeholder="$t('account.cv-profile.summary.placeholder')"
              class="w-full p-4 text-sm leading-relaxed border outline-none rounded-2xl border-slate-200 bg-slate-50/50 focus:bg-white focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
              data-testid="cv-profile-summary-input" />
            <p
              v-else-if="form.summary.trim()"
              class="text-sm leading-relaxed whitespace-pre-line text-slate-700">
              {{ form.summary }}
            </p>
            <p v-else class="text-xs text-slate-400">
              {{ $t('account.cv-profile.summary.empty') }}
            </p>
          </div>
        </section>

        <!-- 2. experience, with career breaks -->
        <section
          id="cv-profile-experience"
          :class="sectionClass"
          data-testid="cv-profile-experience">
          <AmIInputRepeatableList
            :ref="track"
            :items="form.roles"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.roles"
            :item-key="(role: FormRole) => role.key"
            testid="cv-profile-roles"
            list-class="mt-6 space-y-6"
            :empty-text="$t('account.cv-profile.experience.empty')"
            @add="form.roles.push(blankRole())"
            @remove="(index: number) => form.roles.splice(index, 1)">
            <template #header="{ add, canAdd }">
              <div :class="sectionHeadClass">
                <AccountCvProfileSectionHeading
                  :icon="BriefcaseIcon"
                  tone="secondary"
                  :title="$t('account.cv-profile.sections.experience')"
                  :body="$t('account.cv-profile.experience.body')" />
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white shadow-sm rounded-xl bg-primary-600 hover:bg-primary-700 shrink-0 disabled:opacity-50"
                  :disabled="!canAdd"
                  data-testid="cv-profile-add-role"
                  @click="add">
                  <PlusIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.experience.add') }}
                </button>
              </div>
            </template>
            <template #item="{ item, index, editable, draft, finish, remove }">
              <AccountCareerRoleCard
                :role="item"
                :index="index"
                :editable="editable"
                :draft="draft"
                :latest="index === latestRoleIndex"
                :job-country="jobCountry"
                @update="(role: FormRole) => (form.roles[index] = role)"
                @remove="remove"
                @finish="finish"
                @fill="editing = true"
                @match="trackMatch(item.key)" />
            </template>
          </AmIInputRepeatableList>

          <div class="p-5 mt-8 border rounded-2xl border-secondary-200 bg-secondary-50/50">
            <AmIInputRepeatableList
              :ref="track"
              :items="form.careerBreaks"
              :editing="editing"
              :max="CV_PROFILE_LIST_LIMITS.careerBreaks"
              :item-key="(entry: FormBreak) => entry.key"
              testid="cv-profile-breaks"
              list-class="mt-4 space-y-2.5"
              :empty-text="$t('account.cv-profile.breaks.empty')"
              @add="form.careerBreaks.push(blankBreak())"
              @remove="(index: number) => form.careerBreaks.splice(index, 1)">
              <template #header="{ add, canAdd }">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 class="text-sm font-black text-slate-900">
                      {{ $t('account.cv-profile.breaks.title') }}
                      <span class="text-xs font-semibold text-slate-400">{{
                        $t('account.cv-profile.optional')
                      }}</span>
                    </h3>
                    <p class="text-xs text-slate-500">{{ $t('account.cv-profile.breaks.body') }}</p>
                  </div>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-white border rounded-xl text-secondary-700 border-secondary-200 hover:bg-secondary-100 disabled:opacity-50"
                    :disabled="!canAdd"
                    data-testid="cv-profile-add-break"
                    @click="add">
                    <PlusIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.breaks.add') }}
                  </button>
                </div>
              </template>
              <template #item="{ item, editable, draft, finish, remove }">
                <div
                  v-if="editable"
                  class="flex flex-wrap items-center gap-2 p-2.5 bg-white border rounded-xl border-secondary-200"
                  data-testid="cv-profile-break">
                  <input
                    v-model="item.start"
                    maxlength="7"
                    :aria-label="$t('account.cv-profile.role.start')"
                    :placeholder="$t('account.cv-profile.breaks.start')"
                    class="px-3 py-1.5 text-xs border rounded-lg border-slate-200" />
                  <span class="text-xs font-bold text-slate-400">{{
                    $t('account.cv-profile.to')
                  }}</span>
                  <input
                    v-model="item.end"
                    maxlength="7"
                    :aria-label="$t('account.cv-profile.role.end')"
                    :placeholder="$t('account.cv-profile.breaks.end')"
                    class="px-3 py-1.5 text-xs border rounded-lg border-slate-200" />
                  <button
                    v-if="draft"
                    type="button"
                    class="px-2.5 py-1 text-xs font-bold text-white rounded-lg bg-secondary-600"
                    @click="finish">
                    {{ $t('account.cv-profile.done') }}
                  </button>
                  <button
                    type="button"
                    class="px-2.5 py-1 ml-auto text-xs font-bold text-red-600 rounded-lg hover:bg-red-50"
                    @click="remove">
                    {{ $t('account.cv-profile.remove') }}
                  </button>
                </div>
                <span
                  v-else
                  class="inline-flex items-center gap-2 px-3 py-1.5 mr-2 text-xs font-bold bg-white border rounded-full border-secondary-200 text-secondary-800"
                  data-testid="cv-profile-break">
                  <ClockIcon class="w-3.5 h-3.5 text-secondary-600" />{{ shownDate(item.start) }} –
                  {{ shownDate(item.end) }}
                </span>
              </template>
            </AmIInputRepeatableList>
          </div>
        </section>

        <!-- 3. skills -->
        <section id="cv-profile-skills" :class="sectionClass">
          <AmIInputPillBuilder
            :ref="track"
            v-model="form.skills"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.skills"
            :max-length="CV_PROFILE_TEXT_LIMITS.skill"
            testid="cv-profile-skills"
            :add-label="$t('account.cv-profile.skills.add')"
            :submit-label="$t('account.cv-profile.add')"
            :done-label="$t('account.cv-profile.done')"
            :remove-label="$t('account.cv-profile.remove')"
            :placeholder="$t('account.cv-profile.skills.placeholder')"
            :input-label="$t('account.cv-profile.sections.skills')"
            :empty-text="$t('account.cv-profile.skills.empty')"
            :full-text="$t('account.cv-profile.full')"
            :suggestions="skillSuggestions"
            :suggestions-title="
              $t('account.cv-profile.skills.suggested', { soc: preview.currentSoc ?? '' })
            ">
            <template #header>
              <AccountCvProfileSectionHeading
                :icon="SparklesIcon"
                tone="primary"
                :title="$t('account.cv-profile.sections.skills')"
                :body="$t('account.cv-profile.skills.body')" />
            </template>
            <template #below-input>
              <p
                v-if="skillsUnavailable"
                class="text-xs text-slate-500"
                data-testid="cv-profile-skills-unavailable">
                {{ $t('account.cv-profile.skills.unavailable') }}
              </p>
              <!-- ESCO-derived suggestions credit ESCO (openspec skills-data-import) -->
              <NuxtLink
                v-else-if="skillSuggestions.length"
                to="/data-sources#esco"
                class="block text-xs underline text-slate-500 hover:text-primary-700"
                data-testid="cv-profile-skills-esco-credit">
                {{ $t('account.cv-profile.esco-credit') }}
              </NuxtLink>
            </template>
          </AmIInputPillBuilder>
        </section>

        <!-- 4. education -->
        <section id="cv-profile-education" :class="sectionClass">
          <AmIInputRepeatableList
            :ref="track"
            :items="form.education"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.education"
            :item-key="(entry: FormEducation) => entry.key"
            testid="cv-profile-education"
            list-class="mt-5 space-y-4"
            :empty-text="$t('account.cv-profile.education.empty')"
            @add="form.education.push(blankEducation())"
            @remove="(index: number) => form.education.splice(index, 1)">
            <template #header="{ add, canAdd }">
              <div :class="sectionHeadClass">
                <AccountCvProfileSectionHeading
                  :icon="GraduationCapIcon"
                  tone="secondary"
                  :title="$t('account.cv-profile.sections.education')"
                  :body="$t('account.cv-profile.education.body')" />
                <button
                  type="button"
                  :class="addButtonClass"
                  :disabled="!canAdd"
                  data-testid="cv-profile-add-education"
                  @click="add">
                  <PlusIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.education.add') }}
                </button>
              </div>
            </template>
            <template #item="{ item, editable, draft, finish, remove }">
              <div
                v-if="editable"
                class="grid gap-3 p-4 border rounded-2xl border-secondary-200 bg-secondary-50/40 md:grid-cols-3"
                data-testid="cv-profile-education-entry">
                <input
                  v-model="item.level"
                  :maxlength="CV_PROFILE_TEXT_LIMITS.educationField"
                  :aria-label="$t('account.cv-profile.education.level')"
                  :placeholder="$t('account.cv-profile.education.level')"
                  :class="smallInputClass" />
                <input
                  v-model="item.title"
                  :maxlength="CV_PROFILE_TEXT_LIMITS.educationField"
                  :aria-label="$t('account.cv-profile.education.title')"
                  :placeholder="$t('account.cv-profile.education.title')"
                  :class="smallInputClass"
                  data-testid="cv-profile-education-title" />
                <input
                  v-model="item.institution"
                  :maxlength="CV_PROFILE_TEXT_LIMITS.educationField"
                  :aria-label="$t('account.cv-profile.education.institution')"
                  :placeholder="$t('account.cv-profile.education.institution')"
                  :class="smallInputClass" />
                <input
                  v-model="item.grade"
                  :maxlength="CV_PROFILE_TEXT_LIMITS.grade"
                  :aria-label="$t('account.cv-profile.education.grade')"
                  :placeholder="$t('account.cv-profile.education.grade')"
                  :class="smallInputClass" />
                <input
                  v-model="item.endYear"
                  maxlength="4"
                  :aria-label="$t('account.cv-profile.education.year')"
                  :placeholder="$t('account.cv-profile.education.year')"
                  :class="smallInputClass" />
                <div class="flex items-center gap-2">
                  <select
                    v-model="item.status"
                    :aria-label="$t('account.cv-profile.education.status')"
                    class="flex-1 px-3 py-2 text-xs bg-white border rounded-xl border-slate-200">
                    <option value="completed">
                      {{ $t('account.cv-profile.education.completed') }}
                    </option>
                    <option value="in_progress">
                      {{ $t('account.cv-profile.education.in-progress') }}
                    </option>
                  </select>
                  <button
                    v-if="draft"
                    type="button"
                    class="px-3 py-2 text-xs font-bold text-white rounded-xl bg-secondary-600"
                    @click="finish">
                    {{ $t('account.cv-profile.done') }}
                  </button>
                  <button
                    type="button"
                    class="px-2.5 py-2 text-xs font-bold text-red-600 rounded-xl hover:bg-red-50"
                    :aria-label="$t('account.cv-profile.remove')"
                    @click="remove">
                    <XIcon class="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div
                v-else
                class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-2xl border-secondary-200 bg-secondary-50/40"
                data-testid="cv-profile-education-entry">
                <div>
                  <p class="text-sm font-black text-slate-900">
                    {{ [item.level, item.title].filter(Boolean).join(' ') }}
                  </p>
                  <p class="mt-0.5 text-xs text-slate-600">
                    {{ [item.institution, item.grade, item.endYear].filter(Boolean).join(' · ') }}
                  </p>
                </div>
                <span
                  class="px-2.5 py-1 text-xs font-bold rounded-full"
                  :class="
                    item.status === 'in_progress'
                      ? 'bg-warning-100 text-warning-800'
                      : 'bg-white text-secondary-700 border border-secondary-200'
                  ">
                  {{
                    item.status === 'in_progress'
                      ? $t('account.cv-profile.education.in-progress')
                      : $t('account.cv-profile.education.completed')
                  }}
                </span>
              </div>
            </template>
          </AmIInputRepeatableList>
        </section>

        <!-- 5. certifications and licences -->
        <section id="cv-profile-certifications" :class="sectionClass">
          <AmIInputPillBuilder
            :ref="track"
            v-model="form.certifications"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.certifications"
            :max-length="CV_PROFILE_TEXT_LIMITS.certification"
            testid="cv-profile-certifications"
            pill-class="bg-warning-50 text-warning-800 border-warning-200"
            :add-label="$t('account.cv-profile.certifications.add')"
            :submit-label="$t('account.cv-profile.add')"
            :done-label="$t('account.cv-profile.done')"
            :remove-label="$t('account.cv-profile.remove')"
            :placeholder="$t('account.cv-profile.certifications.placeholder')"
            :input-label="$t('account.cv-profile.sections.certifications')"
            :empty-text="$t('account.cv-profile.certifications.empty')"
            :full-text="$t('account.cv-profile.full')"
            :secondary-options="certificationOptions"
            :secondary-label="$t('account.cv-profile.certifications.status')">
            <template #header>
              <AccountCvProfileSectionHeading
                :icon="AwardIcon"
                tone="warning"
                :title="$t('account.cv-profile.sections.certifications')"
                :body="$t('account.cv-profile.certifications.body')" />
            </template>
          </AmIInputPillBuilder>
        </section>

        <!-- 6. projects and volunteering -->
        <section id="cv-profile-projects" :class="sectionClass">
          <AmIInputRepeatableList
            :ref="track"
            :items="form.projects"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.projects"
            :item-key="(entry: FormProject) => entry.key"
            testid="cv-profile-projects"
            list-class="mt-5 space-y-4"
            :empty-text="$t('account.cv-profile.projects.empty')"
            @add="form.projects.push(blankProject())"
            @remove="(index: number) => form.projects.splice(index, 1)">
            <template #header="{ add, canAdd }">
              <div :class="sectionHeadClass">
                <AccountCvProfileSectionHeading
                  :icon="FolderIcon"
                  tone="primary"
                  :title="$t('account.cv-profile.sections.projects')"
                  :body="$t('account.cv-profile.projects.body')" />
                <button
                  type="button"
                  :class="addButtonClass"
                  :disabled="!canAdd"
                  data-testid="cv-profile-add-project"
                  @click="add">
                  <PlusIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.projects.add') }}
                </button>
              </div>
            </template>
            <template #item="{ item, editable, draft, finish, remove }">
              <div
                v-if="editable"
                class="p-4 space-y-3 border rounded-2xl border-primary-100 bg-primary-50/30"
                data-testid="cv-profile-project">
                <div class="flex flex-wrap gap-2">
                  <select
                    v-model="item.kind"
                    :aria-label="$t('account.cv-profile.projects.kind')"
                    class="px-3 py-2 text-xs font-semibold bg-white border rounded-xl border-slate-200">
                    <option value="project">{{ $t('account.cv-profile.projects.project') }}</option>
                    <option value="volunteering">
                      {{ $t('account.cv-profile.projects.volunteering') }}
                    </option>
                  </select>
                  <input
                    v-model="item.title"
                    :maxlength="CV_PROFILE_TEXT_LIMITS.projectTitle"
                    :aria-label="$t('account.cv-profile.projects.title')"
                    :placeholder="$t('account.cv-profile.projects.title')"
                    :class="[smallInputClass, 'flex-1 min-w-[10rem]']" />
                  <button
                    v-if="draft"
                    type="button"
                    class="px-3 py-2 text-xs font-bold text-white rounded-xl bg-primary-600"
                    @click="finish">
                    {{ $t('account.cv-profile.done') }}
                  </button>
                  <button
                    type="button"
                    class="px-2.5 py-2 text-xs font-bold text-red-600 rounded-xl hover:bg-red-50"
                    @click="remove">
                    {{ $t('account.cv-profile.remove') }}
                  </button>
                </div>
                <textarea
                  v-model="item.description"
                  rows="2"
                  :maxlength="CV_PROFILE_TEXT_LIMITS.description"
                  :aria-label="$t('account.cv-profile.projects.description')"
                  :placeholder="$t('account.cv-profile.projects.description')"
                  :class="[smallInputClass, 'w-full']" />
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    v-model="item.start"
                    maxlength="7"
                    :aria-label="$t('account.cv-profile.role.start')"
                    :placeholder="$t('account.cv-profile.breaks.start')"
                    :class="smallInputClass" />
                  <span class="text-xs font-bold text-slate-400">{{
                    $t('account.cv-profile.to')
                  }}</span>
                  <input
                    v-model="item.end"
                    maxlength="7"
                    :aria-label="$t('account.cv-profile.role.end')"
                    :placeholder="$t('account.cv-profile.role.end-placeholder')"
                    :class="smallInputClass" />
                </div>
                <label class="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    v-model="item.hasLink"
                    type="checkbox"
                    class="w-4 h-4 rounded accent-primary-600"
                    data-testid="cv-profile-project-has-link" />
                  {{ $t('account.cv-profile.projects.has-link') }}
                </label>
              </div>
              <div
                v-else
                class="p-4 border rounded-2xl border-primary-100 bg-primary-50/30"
                data-testid="cv-profile-project">
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-white text-primary-800 border border-primary-200">
                    {{ $t(`account.cv-profile.projects.${item.kind}`) }}
                  </span>
                  <p class="text-sm font-black text-slate-900">{{ item.title }}</p>
                  <span v-if="item.start || item.end" class="text-xs text-slate-500">
                    {{
                      $t('account.cv-profile.projects.dates', {
                        start: shownDate(item.start),
                        end: shownDate(item.end)
                      })
                    }}
                  </span>
                  <span
                    v-if="item.hasLink"
                    class="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-full bg-white text-slate-600 border border-slate-200"
                    data-testid="cv-profile-project-link-badge">
                    <LinkIcon class="w-3 h-3" />{{ $t('account.cv-profile.projects.link-badge') }}
                  </span>
                </div>
                <p
                  v-if="item.description"
                  class="mt-1.5 text-xs leading-relaxed whitespace-pre-line text-slate-700">
                  {{ item.description }}
                </p>
              </div>
            </template>
          </AmIInputRepeatableList>
        </section>

        <!-- 7. languages -->
        <section id="cv-profile-languages" :class="sectionClass">
          <AmIInputPillBuilder
            :ref="track"
            v-model="form.languages"
            :editing="editing"
            :max="CV_PROFILE_LIST_LIMITS.languages"
            :max-length="CV_PROFILE_TEXT_LIMITS.language"
            testid="cv-profile-languages"
            pill-class="bg-secondary-50 text-secondary-700 border-secondary-200"
            :add-label="$t('account.cv-profile.languages.add')"
            :submit-label="$t('account.cv-profile.add')"
            :done-label="$t('account.cv-profile.done')"
            :remove-label="$t('account.cv-profile.remove')"
            :placeholder="$t('account.cv-profile.languages.placeholder')"
            :input-label="$t('account.cv-profile.sections.languages')"
            :empty-text="$t('account.cv-profile.languages.empty')"
            :full-text="$t('account.cv-profile.full')"
            :secondary-placeholder="$t('account.cv-profile.languages.level')"
            :secondary-label="$t('account.cv-profile.languages.level')"
            :secondary-max-length="CV_PROFILE_TEXT_LIMITS.languageLevel">
            <template #header>
              <AccountCvProfileSectionHeading
                :icon="GlobeIcon"
                tone="secondary"
                :title="$t('account.cv-profile.sections.languages')"
                :body="$t('account.cv-profile.languages.body')" />
            </template>
          </AmIInputPillBuilder>
        </section>
      </div>

      <!-- sidebar: the live band preview and Save -->
      <aside class="space-y-6 min-[900px]:sticky min-[900px]:top-24">
        <div
          class="overflow-hidden bg-white border shadow-xl rounded-3xl border-slate-200"
          data-testid="cv-profile-band">
          <div
            class="px-6 py-5 text-white bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700">
            <div class="flex items-center justify-between gap-2">
              <p class="text-xs font-bold tracking-wider uppercase text-primary-100">
                {{ $t('account.cv-profile.band.title') }}
              </p>
              <span
                class="px-2.5 py-0.5 text-xs font-bold text-white rounded-full bg-white/20"
                data-testid="cv-profile-band-years">
                {{
                  $t('account.cv-profile.band.years', { years: preview.effectiveYears.toFixed(1) })
                }}
              </span>
            </div>
            <p class="mt-2 text-3xl font-black tracking-tight" data-testid="cv-profile-band-name">
              {{ $t(`account.cv-profile.band.names.${preview.band}`) }}
            </p>
            <div class="grid grid-cols-4 gap-1.5 mt-4 text-[10px] font-bold text-center">
              <div
                v-for="band in EXPERIENCE_BANDS"
                :key="band"
                class="px-1 py-1.5 rounded-lg"
                :class="
                  band === preview.band
                    ? 'bg-white text-primary-800 shadow-sm'
                    : 'bg-white/15 text-primary-100'
                ">
                <div class="truncate">{{ $t(`account.cv-profile.band.names.${band}`) }}</div>
                <div class="text-[9px] font-medium opacity-80">
                  {{ $t(`account.cv-profile.band.ranges.${band}`) }}
                </div>
              </div>
            </div>
          </div>
          <div class="p-5 space-y-3 text-xs">
            <div class="p-3 border rounded-xl border-primary-100 bg-primary-50/60">
              <p class="font-bold tracking-wider uppercase text-[10px] text-primary-800">
                {{ $t('account.cv-profile.band.current-line') }}
              </p>
              <p class="mt-0.5 font-bold text-slate-900" data-testid="cv-profile-band-current">
                {{ currentLineLabel }}
              </p>
            </div>
            <p v-if="form.roles.length" class="font-bold text-slate-700">
              {{ $t('account.cv-profile.band.how') }}
            </p>
            <ul class="space-y-2" data-testid="cv-profile-band-breakdown">
              <li
                v-for="(row, index) in preview.roles"
                :key="form.roles[index]?.key ?? index"
                class="flex items-start justify-between gap-2 p-3 border rounded-xl"
                :class="
                  row.currentLine
                    ? 'border-primary-200 bg-primary-50/40'
                    : 'border-slate-200 bg-slate-50/70'
                ">
                <span class="min-w-0 space-y-1">
                  <span class="block font-bold truncate text-slate-900">{{
                    form.roles[index]?.title || $t('account.cv-profile.role.new')
                  }}</span>
                  <span class="flex flex-wrap items-center gap-1">
                    <span v-if="row.missingDates" class="font-semibold text-warning-800">{{
                      $t('account.cv-profile.band.no-dates')
                    }}</span>
                    <span v-else class="text-slate-500">{{
                      $t('account.cv-profile.band.role-years', {
                        years: (row.countedMonths / 12).toFixed(1)
                      })
                    }}</span>
                    <span
                      class="px-1.5 py-0.5 text-[10px] font-bold rounded-full"
                      :class="
                        row.currentLine
                          ? 'bg-primary-100 text-primary-800'
                          : 'bg-secondary-100 text-secondary-700'
                      ">
                      {{
                        row.currentLine
                          ? $t('account.cv-profile.band.current-field')
                          : $t('account.cv-profile.band.transfer', {
                              factor: row.fieldMultiplier.toFixed(2)
                            })
                      }}
                    </span>
                    <span
                      v-if="form.roles[index]?.partTime"
                      class="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-warning-100 text-warning-800"
                      >{{ $t('account.cv-profile.band.part-time') }}</span
                    >
                  </span>
                </span>
                <span
                  class="px-2 py-1 text-xs font-black bg-white border rounded-lg border-slate-200 text-primary-700 shrink-0">
                  {{
                    $t('account.cv-profile.band.role-effective', {
                      years: ((row.countedMonths * row.monthlyWeight) / 12).toFixed(1)
                    })
                  }}
                </span>
              </li>
            </ul>
            <p
              v-if="preview.overlapMonths"
              class="p-2.5 font-medium border rounded-xl border-secondary-200 bg-secondary-50 text-secondary-700"
              data-testid="cv-profile-band-overlap">
              {{ $t('account.cv-profile.band.overlap', { count: preview.overlapMonths }) }}
            </p>
            <p
              v-if="factorsUnavailable"
              class="p-2.5 font-medium border rounded-xl border-warning-200 bg-warning-50 text-warning-800"
              data-testid="cv-profile-band-fallback">
              {{ $t('account.cv-profile.band.fallback') }}
            </p>
            <p class="text-slate-500">{{ $t('account.cv-profile.band.preview-note') }}</p>
            <!-- the transfer factors come from ESCO career overlaps (openspec skills-data-import) -->
            <NuxtLink
              to="/data-sources#esco"
              class="block underline text-slate-500 hover:text-primary-700"
              data-testid="cv-profile-band-esco-credit">
              {{ $t('account.cv-profile.esco-credit') }}
            </NuxtLink>
          </div>
        </div>

        <div
          id="cv-profile-save-card"
          class="overflow-hidden bg-white shadow-xl rounded-3xl ring-2 ring-primary-500 scroll-mt-24"
          data-testid="cv-profile-save-card">
          <div
            class="flex items-center justify-between px-6 py-4 border-b border-primary-100 bg-linear-to-r from-primary-50 to-secondary-50">
            <h2 class="text-base font-black text-slate-900">
              {{ $t('account.cv-profile.save.title') }}
            </h2>
            <span
              class="px-2.5 py-1 text-xs font-bold text-white rounded-full bg-primary-600"
              data-testid="cv-profile-version">
              {{
                versionNumber
                  ? $t('account.cv-profile.save.version', {
                      version: versionNumber,
                      max: CV_VERSION_MAX_KEEP
                    })
                  : $t('account.cv-profile.save.unsaved')
              }}
            </span>
          </div>
          <div class="p-6">
            <p class="text-xs leading-relaxed text-slate-600">
              {{ $t('account.cv-profile.save.body', { max: CV_VERSION_MAX_KEEP }) }}
            </p>
            <label
              v-if="askConsent"
              class="flex items-start gap-2 p-3 mt-4 text-xs font-semibold leading-relaxed border rounded-xl border-slate-200 text-slate-700"
              data-testid="cv-profile-ai-consent-label">
              <input
                v-model="aiConsent"
                type="checkbox"
                class="w-4 h-4 mt-0.5 rounded accent-primary-600 shrink-0"
                data-testid="cv-profile-ai-consent" />
              {{ $t('account.cv-profile.manual.consent') }}
            </label>
            <p
              v-if="saveError"
              role="alert"
              class="mt-3 text-xs font-semibold text-red-600"
              data-testid="cv-profile-save-error">
              {{ saveError }}
            </p>
            <button
              type="button"
              class="flex items-center justify-center w-full gap-2 px-4 py-3.5 mt-4 text-sm font-bold text-white shadow-md rounded-xl bg-linear-to-r from-primary-600 to-secondary-600 hover:from-primary-700 hover:to-secondary-700 disabled:opacity-60"
              :class="{ 'cursor-wait': saving }"
              :disabled="saving"
              :aria-busy="saving || undefined"
              data-testid="cv-profile-save"
              @click="save">
              <LoaderCircleIcon
                v-if="saving"
                class="w-4 h-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
                data-testid="cv-profile-save-spinner" />
              <CheckIcon v-else class="w-4 h-4" aria-hidden="true" />
              {{
                saving
                  ? $t('account.cv-profile.save.scoring')
                  : $t('account.cv-profile.save.submit')
              }}
            </button>
            <p
              class="flex items-start gap-2 pt-4 mt-4 text-xs leading-relaxed border-t text-slate-500 border-slate-100">
              <LockIcon class="w-4 h-4 mt-0.5 text-primary-600 shrink-0" />{{
                $t('account.cv-profile.save.lock')
              }}
            </p>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
// The career profile form on /account/profile (openspec cv-confirm-form): every section of the
// confirmed profile, read-first with an Edit switch (manual entry starts in Edit), "Add" buttons
// that work in read mode, and a sidebar with the live experience band and Save. The band here is a
// preview from the same calculation the server runs; saving works it out again on the server.
import type { PropType } from 'vue';
import type { JobCountry } from '~/composables/useJobDictionary';
import {
  Award as AwardIcon,
  Briefcase as BriefcaseIcon,
  Check as CheckIcon,
  Clock as ClockIcon,
  Eye as EyeIcon,
  Folder as FolderIcon,
  Globe as GlobeIcon,
  GraduationCap as GraduationCapIcon,
  Info as InfoIcon,
  Link as LinkIcon,
  LoaderCircle as LoaderCircleIcon,
  Lock as LockIcon,
  Pencil as PencilIcon,
  Plus as PlusIcon,
  Sparkles as SparklesIcon,
  Upload as UploadIcon,
  User as UserIcon,
  X as XIcon
} from 'lucide-vue-next';
import {
  bandRoles,
  blankBreak,
  blankEducation,
  blankProject,
  blankRole,
  type FormBreak,
  type FormEducation,
  formFromProfile,
  type FormProject,
  type FormRole,
  profileFromForm
} from '~/helpers/confirmProfileForm';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import {
  type ConfirmedCvProfile,
  CV_PROFILE_LIST_LIMITS,
  CV_PROFILE_TEXT_LIMITS,
  CV_VERSION_MAX_KEEP,
  type CvVersion,
  type CvVersionSource,
  normalizeConfirmedCvProfile
} from '~~/shared/utils/cvConfirm';
import {
  calculateExperienceBand,
  EXPERIENCE_BANDS,
  latestDatedRoleIndex
} from '~~/shared/utils/experienceBand';

const props = defineProps({
  initialProfile: { type: Object as PropType<ConfirmedCvProfile>, required: true },
  source: { type: String as PropType<CvVersionSource>, required: true },
  sourceCvId: { type: String as PropType<string | null>, default: null },
  startEditing: { type: Boolean, default: false },
  manual: { type: Boolean, default: false },
  /** Match roles that have no SOC code yet as soon as the form opens (a fresh AI read). */
  matchOnOpen: { type: Boolean, default: false },
  /** The account profile's matched role: the current line of work when no role has one. */
  fallbackSocCode: { type: String as PropType<string | null>, default: null },
  fallbackGroup: { type: String as PropType<string | null>, default: null },
  latestVersion: { type: Number as PropType<number | null>, default: null },
  /**
   * Where the account works: roles are matched in that country's job groups, as the server checks
   * them (openspec us-accounts-profile). The site's country when not given.
   */
  jobCountry: { type: String as PropType<JobCountry>, default: undefined },
  /** The user hasn't agreed to an AI reading their career profile yet (openspec cv-score). */
  needsConsent: { type: Boolean, default: false },
  eyebrow: { type: String, default: '' },
  heading: { type: String, required: true },
  intro: { type: String, required: true }
});

const emit = defineEmits<{ saved: [version: CvVersion] }>();

const { t } = useI18n();
const socLabel = useSocLabel();
const { showToast } = useSystemToast();
const { errorMessage, fetchSkillSuggestions, fetchTransferFactors, saveVersion } =
  useConfirmedCvProfile();
const { matchRoleTitle } = useCvReadConfirm();

const SECTIONS = [
  { id: 'cv-profile-summary', key: 'summary', icon: UserIcon },
  { id: 'cv-profile-experience', key: 'experience', icon: BriefcaseIcon },
  { id: 'cv-profile-skills', key: 'skills', icon: SparklesIcon },
  { id: 'cv-profile-education', key: 'education', icon: GraduationCapIcon },
  { id: 'cv-profile-certifications', key: 'certifications', icon: AwardIcon },
  { id: 'cv-profile-projects', key: 'projects', icon: FolderIcon },
  { id: 'cv-profile-languages', key: 'languages', icon: GlobeIcon }
];

const sectionClass =
  'p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200';
const sectionHeadClass =
  'flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100';
const addButtonClass =
  'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border rounded-xl shrink-0 text-primary-700 bg-primary-50 border-primary-200 hover:bg-primary-100 disabled:opacity-50';
const smallInputClass = 'px-3 py-2 text-xs bg-white border rounded-xl border-slate-200';

const form = ref(formFromProfile(props.initialProfile));
const editing = ref(props.startEditing);
const summaryOpen = ref(false);
const versionNumber = ref(props.latestVersion);
const saving = ref(false);
const saveError = ref('');
// a manual save asks once for the AI consent the score needs; an uploaded CV's read already had it
const aiConsent = ref(false);
const consentRefused = ref(false);
const askConsent = computed(
  () => props.needsConsent && (props.source === 'manual' || consentRefused.value)
);

const certificationOptions = computed(() =>
  (['held', 'in_progress', 'part_qualified'] as const).map((value) => ({
    value,
    label: t(`account.cv-profile.certifications.statuses.${value}`)
  }))
);

// ---- the live band preview ----
const factors = ref<Record<string, number>>({});
const factorsUnavailable = ref(false);
const preview = computed(() =>
  calculateExperienceBand({
    roles: bandRoles(form.value),
    transferFactors: factors.value,
    fallbackSocCode: props.fallbackSocCode
  })
);

// a date as the read view shows it: "present" translated, a missing one as "?"
const shownDate = (value: string): string =>
  !value.trim()
    ? t('account.cv.result.unknown-date')
    : value.trim().toLowerCase() === 'present'
      ? t('account.cv.result.present')
      : value;

// the role tagged "Most recent", by the same rule the band picks the current line of work with
const latestRoleIndex = computed(() => latestDatedRoleIndex(bandRoles(form.value)));

const currentLineLabel = computed(() => {
  const soc = preview.value.currentSoc;
  if (!soc) {
    return t('account.cv-profile.band.no-current');
  }
  const group =
    form.value.roles.find((role) => role.socCode === soc && role.matchedRole)?.matchedRole ??
    (soc === props.fallbackSocCode ? props.fallbackGroup : null);
  const code = socLabel(soc);
  return group ? `${group} · ${code}` : code;
});

const otherSocs = computed(() => [
  ...new Set(form.value.roles.flatMap((role) => (role.socCode ? [role.socCode] : [])))
]);

let factorRequest = 0;
const refreshFactors = useDebounceFn(async (): Promise<void> => {
  const current = preview.value.currentSoc;
  const request = ++factorRequest;
  if (!current) {
    factors.value = {};
    factorsUnavailable.value = false;
    return;
  }
  try {
    const result = await fetchTransferFactors(current, otherSocs.value);
    if (request === factorRequest) {
      factors.value = result.factors;
      factorsUnavailable.value = result.unavailable;
    }
  } catch {
    if (request === factorRequest) {
      factors.value = {};
      factorsUnavailable.value = true;
    }
  }
}, 300);

watch(
  () => `${preview.value.currentSoc}|${otherSocs.value.join(',')}`,
  () => void refreshFactors(),
  { immediate: true }
);

// ---- ESCO skill suggestions for the current line of work ----
const skillSuggestions = ref<string[]>([]);
const skillsUnavailable = ref(false);
watch(
  () => preview.value.currentSoc,
  async (soc) => {
    skillSuggestions.value = [];
    skillsUnavailable.value = false;
    if (!soc) {
      return;
    }
    try {
      const result = await fetchSkillSuggestions(soc);
      if (soc === preview.value.currentSoc) {
        skillSuggestions.value = result.skills.map((skill) => skill.label);
        skillsUnavailable.value = result.unavailable;
      }
    } catch {
      // a late failure for an earlier SOC code mustn't cover the newer one's suggestions
      if (soc === preview.value.currentSoc) {
        skillsUnavailable.value = true;
      }
    }
  },
  { immediate: true }
);

// ---- matching each role's title to a SOC group ----
/**
 * A clear match fills in the role's group; anything else leaves "Choose" for the user. The lookup
 * is shared with /account/score's "Confirm and score" (useCvReadConfirm); a failed one isn't
 * kept, so the next blur tries again.
 */
const autoMatch = async (key: number): Promise<void> => {
  const role = form.value.roles.find((item) => item.key === key);
  const title = role?.title.trim() ?? '';
  if (!role || role.socCode || title.length < 2) {
    return;
  }
  const option = await matchRoleTitle(title, props.jobCountry).catch(() => null);
  const index = form.value.roles.findIndex((item) => item.key === key);
  const now = form.value.roles[index];
  // the user may have typed on, picked a group or removed the role meanwhile
  if (!now || now.socCode || now.title.trim() !== title) {
    return;
  }
  if (option) {
    form.value.roles[index] = {
      ...now,
      socCode: option.id_code,
      matchedRole: option.group_name,
      matchedTitle: title
    };
  }
};

onMounted(() => {
  if (props.matchOnOpen) {
    for (const role of form.value.roles) {
      trackMatch(role.key);
    }
  }
});

// ---- entries added in Read mode ----
// The lists keep the entries added in Read mode open, and the pill sections an open "Add" box.
// Saving or loading replaces every entry (blank ones dropped, so positions move), so both are
// finished then, as leaving edit mode would. Not through `editing`: in Read mode it doesn't change.
type Resettable = { clearDrafts?: () => void; closeAdder?: () => void };
const resettable = new Set<Resettable>();
const track = (component: unknown): void => {
  if (component) {
    resettable.add(component as Resettable);
  }
};
const finishEntries = (): void => {
  for (const component of resettable) {
    component.clearDrafts?.();
    component.closeAdder?.();
  }
};

// Matches still looking up. Clicking Save blurs the title it follows, so a match can start a moment
// before the save: the save waits for them, or the role would go without its group.
const pendingMatches = new Set<Promise<void>>();
const trackMatch = (key: number): void => {
  const task = autoMatch(key).finally(() => pendingMatches.delete(task));
  pendingMatches.add(task);
};

// ---- save ----
const save = async (): Promise<void> => {
  saveError.value = '';
  saving.value = true;
  try {
    await Promise.all([...pendingMatches]);
    const profile = profileFromForm(form.value);
    // the server checks it all again; this only catches a bad date before the round trip
    if (!normalizeConfirmedCvProfile(profile)) {
      saveError.value = t('account.cv.errors.invalid-cv-profile');
      editing.value = true;
      return;
    }
    if (askConsent.value && !aiConsent.value) {
      saveError.value = t('account.cv.errors.ai-consent-required');
      return;
    }
    const consent = askConsent.value ? { aiConsent: true } : {};
    const version = await saveVersion({
      source: props.source,
      sourceCvId: props.sourceCvId,
      profile,
      ...consent
    }).catch((caught: unknown) => {
      // the source CV was deleted since this page opened: the edits are the user's own now
      if (props.sourceCvId !== null && cvErrorReason(caught) === 'cv-not-found') {
        return saveVersion({ source: 'manual', sourceCvId: null, profile, ...consent });
      }
      throw caught;
    });
    form.value = formFromProfile(version.profile);
    finishEntries();
    versionNumber.value = version.version;
    editing.value = false;
    summaryOpen.value = false;
    showToast(
      t('account.cv-profile.save.title'),
      t('account.cv-profile.save.saved', { version: version.version }),
      'success'
    );
    emit('saved', version);
  } catch (caught) {
    // a save that turned manual (its CV was deleted) asks for consent here, rather than fail again
    consentRefused.value ||= cvErrorReason(caught) === 'ai-consent-required';
    saveError.value = errorMessage(caught);
    showToast(t('account.cv-profile.save.title'), saveError.value, 'error');
  } finally {
    saving.value = false;
  }
};

/**
 * The top bar's save. A manual profile's consent box sits on the Save card: without the tick, say
 * so and bring the card into view rather than save.
 */
const saveFromTop = async (): Promise<void> => {
  if (askConsent.value && !aiConsent.value) {
    saveError.value = t('account.cv.errors.ai-consent-required');
    document.getElementById('cv-profile-save-card')?.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  await save();
};

/** Swap the form's contents (loading another CV's read); the parent asks first. */
const replaceProfile = (profile: ConfirmedCvProfile, match = false): void => {
  form.value = formFromProfile(profile);
  finishEntries();
  // nothing from before the load stays on screen: an old error, or the summary box left open
  saveError.value = '';
  summaryOpen.value = false;
  if (match) {
    for (const role of form.value.roles) {
      trackMatch(role.key);
    }
  }
};

defineExpose({ replaceProfile });
</script>
