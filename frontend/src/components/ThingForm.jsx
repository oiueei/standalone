import { Select, TextInput, TextArea, NumberInput, ToggleButton } from 'hds-react';
import { useTranslation } from 'react-i18next';
import useTheeeme from '../hooks/useTheeeme';
import {
  DATE_TYPES,
  DETAIL_TYPES,
  AVAILABILITY_VALUES,
  CONDITION_VALUES,
  ORDER_MAX_BOUNDS,
  ORDER_NOTICE_BOUNDS,
  ASSET_LENGTHS,
  ASSET_NOTICE_BOUNDS,
  ASSET_HORIZON_BOUNDS,
  kindHasUnits,
} from '../constants/things';
import RadioOptionGroup from './RadioOptionGroup';
import BoundedNumberInput from './BoundedNumberInput';
import ImageUpload from './ImageUpload';
import GalleryUpload from './GalleryUpload';
import PdfUpload from './PdfUpload';
import FieldNotice from './FieldNotice';
import OpeningHoursField from './OpeningHoursField';
import WeekdayChips from './WeekdayChips';
import { OPENING_HOURS_EXAMPLE } from '../utils/rental';
import ApprovalNotice from './ApprovalNotice';
import { useLocalized, localizedHelper } from '../utils/localized';
import hdsLang from '../utils/hdsLang';
import sayErrorOnLeave from '../utils/sayErrorOnLeave';

// A code sample, not UI copy: the keys are the language codes the server accepts.
const TEXT_EXAMPLE = '{"es": "Las cosas de mamá", "ca": "Les coses de mama"}';

/**
 * The shared field cluster of the Add and Edit thing forms: the endless toggle,
 * headline, description, price, the availability/condition/location detail fields,
 * the per-thing tags select, the thumbnail upload and gallery.
 *
 * There is no selector of verbs: a thing's verb follows its collection's kind and
 * its price (a stall gives or sells, a library lends or rents out, a shed books),
 * and the server puts it. The fields shown follow the **kind**, not the verb, so
 * typing a price never makes another field appear or vanish: a stall has the
 * "endless" switch and the static availability hint, a library the deposit, every
 * kind its condition and place. `type` is the verb the price makes — read here only
 * for the few things that really do depend on it (the detail fields).
 *
 * Controlled: each value + setter is owned by the page. `priceAllowed` is false in a
 * community group whose members may not set a price (there is no price field at all);
 * `approvalCatalogue` lists the verb the deployment's policy withholds from this
 * account for the price typed, so the notice says so instead of letting it be sent.
 * `verbFollowsPrice` is false when the server will not change the verb with the price
 * (a thing with no collection, or one a mixed collection kept from the other
 * family): the line under the price ("No price, it's a gift") would promise what does
 * not happen, so the label is the neutral one and the line is left out.
 * A shed's space and a library's thing also ask how many identical ones there are
 * (`units`, 1 to 20): up to that many can be booked, or lent out, at once.
 * A space in a shed that lets each thing keep its own schedule (`scheduleUnit`: `'HOUR'`
 * or `'DAY'`, the shed's unit; `null` everywhere else) is asked for it right after its
 * place: its own opening hours (the JSON field of the Availability page) or its own
 * days. Left blank, it follows the shed's.
 * A studio's thing asks how many days ahead it is ordered and how many fit in one order
 * (`orderNoticeDays`, `orderMaxQuantity`); its price is optional and changes nothing.
 * A pool's shared thing asks how it is booked (`asset`: `{ unit, min, max, notice,
 * horizon }`, lengths in the unit shown — days, or whole hours — and `setAsset` taking a
 * partial update); a change of unit puts the lengths back to that unit's defaults.
 * `onHeadlineBlur` lets the page say the title was left (its "required" error shows only
 * then). `idPrefix` is `add-thing` or `edit-thing`.
 */
export default function ThingForm({
  idPrefix,
  errors,
  onHeadlineBlur,
  kind,
  type,
  priceAllowed = true,
  verbFollowsPrice = true,
  approvalCatalogue = [],
  isEndless,
  setIsEndless,
  units = 1,
  setUnits = () => {},
  orderNoticeDays = ORDER_NOTICE_BOUNDS.fallback,
  setOrderNoticeDays = () => {},
  orderMaxQuantity = ORDER_MAX_BOUNDS.fallback,
  setOrderMaxQuantity = () => {},
  asset = null,
  setAsset = () => {},
  headline,
  setHeadline,
  description,
  setDescription,
  fee,
  setFee,
  feeStep,
  deposit,
  setDeposit,
  depositStep,
  availability,
  setAvailability,
  condition,
  setCondition,
  location,
  setLocation,
  // A network's things are placed by their dinamizador's pickup point: no location asked.
  askLocation = true,
  collectionTags = [],
  tags,
  setTags,
  imageLabel,
  thumbnail,
  setThumbnail,
  thumbnailUrl,
  gallery,
  setGallery,
  instructionsUrl = '',
  setInstructions,
  scheduleUnit = null,
  ownOpeningHours = {},
  setOwnOpeningHours = () => {},
  ownOpenWeekdays = [],
  setOwnOpenWeekdays = () => {},
  onOwnHoursValidityChange,
}) {
  const { t, i18n } = useTranslation();
  const L = useLocalized();
  const { toggleTheme } = useTheeeme();

  const showEndless = kind === 'STALL';
  const showUnits = kindHasUnits(kind);
  // A thing in a swap is traded for things, never for money: no price.
  const showFee = priceAllowed && kind !== 'SWAP';
  // Deposit is a guarantee that comes back, not part of the price — a library's
  // things only. Its own gate, never the price's: a rental carries both, a loan only
  // this. A gift, a sale or a reservation has nothing to give back.
  const showDeposit = kind === 'LIBRARY';
  // A studio's thing is ordered a number of days ahead, and a number of them at a time.
  const showOrderRules = kind === 'STUDIO';
  // A pool's shared thing: how it is booked, for how long, how far ahead.
  const showAssetRules = kind === 'POOL' && !!asset;
  const assetBounds = asset ? ASSET_LENGTHS[asset.unit] : ASSET_LENGTHS.DAY;
  const byHour = asset?.unit === 'HOUR';
  const chooseAssetUnit = (unit) => {
    if (unit === asset.unit) return;
    const [min, max] = ASSET_LENGTHS[unit].defaults;
    setAsset({ unit, min, max });
  };
  const isDetailType = DETAIL_TYPES.includes(type);
  const showSpacer = (showFee || showDeposit) && isDetailType;
  const showDetailFields = isDetailType;
  // The static availability hint (IMMEDIATE / NEXT_WEEK / …) is only ever shown
  // for non-date types: a library's and a shed's things render *live* availability
  // from the booking calendar instead (ThingInfoRows), so a value collected here
  // would never surface anywhere. Condition and location still matter for them.
  const showAvailability = showDetailFields && !DATE_TYPES.includes(type);
  const priceLabel =
    verbFollowsPrice && kind === 'STALL'
      ? t('thingForm.priceStall')
      : verbFollowsPrice && kind === 'LIBRARY'
        ? t('thingForm.priceLibrary')
        : t('addThing.priceOptionalLabel');
  const priceHelper = !verbFollowsPrice
    ? undefined
    : kind === 'STALL'
      ? t('thingForm.priceStallHelp')
      : kind === 'LIBRARY'
        ? t('thingForm.priceLibraryHelp')
        : undefined;

  // HDS Select wants the selected option object(s), never a bare string: handed
  // a string it can't resolve against `options`, it renders that string
  // verbatim — which is how a raw `GIFT_THING` ends up in the type box when the
  // collection's allowlist doesn't offer the default. Build each list once so
  // `value` can be matched against the same array `options` is given.
  const availabilityOptions = AVAILABILITY_VALUES.map((v) => ({
    label: t('availability.' + v),
    value: v,
  }));
  const conditionOptions = CONDITION_VALUES.map((v) => ({ label: t('condition.' + v), value: v }));

  return (
    <>
      {showEndless && (
        <ToggleButton
          id={`${idPrefix}-is-endless`}
          variant="inline"
          label={t('endless.label')}
          checked={isEndless}
          onChange={(val) => setIsEndless(!val)}
          theme={toggleTheme}
        />
      )}
      <FieldNotice
        id={`${idPrefix}-localized-info`}
        fieldId={`${idPrefix}-headline`}
        label={t('localized.infoTitle')}
        example={TEXT_EXAMPLE}
        after={t('localized.textNoticeAfter')}
      >
        {t('localized.textNotice')}
      </FieldNotice>
      <TextInput
        id={`${idPrefix}-headline`}
        label={t('addThing.titleLabel')}
        value={headline}
        onChange={(e) => setHeadline(e.target.value)}
        onBlur={(event) => {
          onHeadlineBlur?.();
          sayErrorOnLeave(event);
        }}
        required
        aria-invalid={!!errors.headline}
        invalid={!!errors.headline}
        errorText={errors.headline}
        helperText={localizedHelper(headline, 64, t)}
        aria-describedby={`${idPrefix}-localized-info`}
      />
      <TextArea
        id={`${idPrefix}-description`}
        label={t('addThing.descriptionLabel')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        invalid={!!errors.description}
        errorText={errors.description}
        helperText={localizedHelper(description, 2000, t)}
        aria-describedby={`${idPrefix}-localized-info`}
      />
      {showFee && (
        <NumberInput
          id={`${idPrefix}-fee`}
          label={priceLabel}
          helperText={priceHelper}
          value={fee === '' ? '' : Number(fee)}
          onChange={(e) => setFee(e.target.value)}
          min={0}
          step={feeStep}
          unit="EUR"
          invalid={!!errors.fee}
          errorText={errors.fee}
        />
      )}
      {showUnits && (
        <BoundedNumberInput
          id={`${idPrefix}-units`}
          label={t('thingForm.unitsLabel')}
          helperText={t(kind === 'LIBRARY' ? 'thingForm.unitsHelpLibrary' : 'thingForm.unitsHelp')}
          value={units}
          onChange={setUnits}
          min={1}
          max={20}
          fallback={1}
          invalid={!!errors.units}
          errorText={errors.units}
        />
      )}
      {showOrderRules && (
        <>
          <BoundedNumberInput
            id={`${idPrefix}-order-notice`}
            label={t('thingForm.orderNoticeLabel')}
            helperText={t('thingForm.orderNoticeHelp')}
            value={orderNoticeDays}
            onChange={setOrderNoticeDays}
            {...ORDER_NOTICE_BOUNDS}
            invalid={!!errors.order_notice_days}
            errorText={errors.order_notice_days}
          />
          <BoundedNumberInput
            id={`${idPrefix}-order-max`}
            label={t('thingForm.orderMaxLabel')}
            helperText={t('thingForm.orderMaxHelp')}
            value={orderMaxQuantity}
            onChange={setOrderMaxQuantity}
            {...ORDER_MAX_BOUNDS}
            invalid={!!errors.order_max_quantity}
            errorText={errors.order_max_quantity}
          />
        </>
      )}
      {showAssetRules && (
        <>
          <RadioOptionGroup
            idPrefix={`${idPrefix}-asset-unit`}
            name={`${idPrefix}-asset-unit`}
            label={t('thingForm.assetUnitLabel')}
            options={[
              { value: 'DAY', label: t('thingForm.assetUnitDay') },
              { value: 'HOUR', label: t('thingForm.assetUnitHour') },
            ]}
            value={asset.unit}
            onChange={chooseAssetUnit}
          />
          <BoundedNumberInput
            key={`min-${asset.unit}`}
            id={`${idPrefix}-asset-min`}
            label={t(byHour ? 'thingForm.assetMinHours' : 'thingForm.assetMinDays')}
            value={asset.min}
            onChange={(min) => setAsset({ min })}
            min={assetBounds.min}
            max={assetBounds.max}
            fallback={assetBounds.defaults[0]}
            invalid={!!errors.asset_min}
            errorText={errors.asset_min}
          />
          <BoundedNumberInput
            key={`max-${asset.unit}`}
            id={`${idPrefix}-asset-max`}
            label={t(byHour ? 'thingForm.assetMaxHours' : 'thingForm.assetMaxDays')}
            value={asset.max}
            onChange={(max) => setAsset({ max })}
            min={assetBounds.min}
            max={assetBounds.max}
            fallback={assetBounds.defaults[1]}
            invalid={!!errors.asset_max}
            errorText={errors.asset_max}
          />
          <BoundedNumberInput
            id={`${idPrefix}-asset-notice`}
            label={t('thingForm.assetNoticeLabel')}
            helperText={t('thingForm.assetNoticeHelp')}
            value={asset.notice}
            onChange={(notice) => setAsset({ notice })}
            {...ASSET_NOTICE_BOUNDS}
          />
          <BoundedNumberInput
            id={`${idPrefix}-asset-horizon`}
            label={t('thingForm.assetHorizonLabel')}
            helperText={t('thingForm.assetHorizonHelp')}
            value={asset.horizon}
            onChange={(horizon) => setAsset({ horizon })}
            {...ASSET_HORIZON_BOUNDS}
          />
        </>
      )}
      {approvalCatalogue.length > 0 && (
        <ApprovalNotice kind="thing_types" catalogue={approvalCatalogue} />
      )}
      {/* No default, never pre-filled, and never presented ahead of the price:
          a deposit is exclusionary by nature (DESIGN §6 — no dark pattern nudges
          someone towards asking for one) and the helper text names it as what
          it is, a guarantee given back, not a cost. */}
      {showDeposit && (
        <NumberInput
          id={`${idPrefix}-deposit`}
          label={t('addThing.depositLabel')}
          helperText={t('addThing.depositHelper')}
          value={deposit === '' ? '' : Number(deposit)}
          onChange={(e) => setDeposit(e.target.value)}
          min={0}
          step={depositStep}
          unit="EUR"
          invalid={!!errors.deposit}
          errorText={errors.deposit}
        />
      )}
      {showSpacer && <div className="spacer-xxxx" />}
      {showAvailability && (
        <Select
          id={`${idPrefix}-availability`}
          texts={{
            label: t('addThing.availabilityLabel'),
            placeholder: t('common.chooseOne'),
            language: hdsLang(i18n.language),
          }}
          options={availabilityOptions}
          value={availabilityOptions.filter((o) => o.value === availability)}
          onChange={(sel) => setAvailability(sel.length > 0 ? sel[0].value : '')}
          clearable
        />
      )}
      {showDetailFields && (
        <>
          <Select
            id={`${idPrefix}-condition`}
            texts={{
              label: t('addThing.conditionLabel'),
              placeholder: t('common.chooseOne'),
              language: hdsLang(i18n.language),
            }}
            options={conditionOptions}
            value={conditionOptions.filter((o) => o.value === condition)}
            onChange={(sel) => setCondition(sel.length > 0 ? sel[0].value : '')}
            clearable
          />
          {askLocation && (
            <TextInput
              id={`${idPrefix}-location`}
              label={t('addThing.locationLabel')}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              helperText={`${location.length}/64`}
              invalid={!!errors.location}
              errorText={errors.location}
            />
          )}
        </>
      )}
      {scheduleUnit === 'HOUR' && (
        <div>
          <FieldNotice
            id={`${idPrefix}-own-hours-notice`}
            label={t('thingForm.ownHoursLabel')}
            example={OPENING_HOURS_EXAMPLE}
            after={t('openingHours.noticeAfter')}
          >
            {t('openingHours.noticeBefore')}
          </FieldNotice>
          <OpeningHoursField
            id={`${idPrefix}-own-hours`}
            label={t('thingForm.ownHoursLabel')}
            required={false}
            helperText={t('thingForm.ownScheduleHelp')}
            value={ownOpeningHours}
            onChange={setOwnOpeningHours}
            onValidityChange={onOwnHoursValidityChange}
          />
        </div>
      )}
      {scheduleUnit === 'DAY' && (
        <WeekdayChips
          labelId={`${idPrefix}-own-days-label`}
          labelKey="thingForm.ownDaysLabel"
          helperKey="thingForm.ownScheduleHelp"
          weekdays={ownOpenWeekdays}
          setWeekdays={setOwnOpenWeekdays}
        />
      )}
      {collectionTags.length > 0 && (
        <Select
          multiSelect
          id={`${idPrefix}-tags`}
          texts={{
            label: t('addThing.tagsLabel'),
            placeholder: t('addThing.tagsPlaceholder'),
            assistive: t('addThing.tagsHelper'),
            language: hdsLang(i18n.language),
          }}
          options={collectionTags.map((tg) => ({ label: L(tg), value: tg }))}
          value={tags.map((tg) => ({ label: L(tg), value: tg }))}
          onChange={(opts) => setTags(opts.map((o) => o.value))}
        />
      )}
      <ImageUpload
        id={`${idPrefix}-thumbnail`}
        label={imageLabel}
        value={thumbnail}
        onChange={setThumbnail}
        currentUrl={thumbnailUrl}
        folder="oiueei/things"
      />
      <GalleryUpload items={gallery} onChange={setGallery} />
      <PdfUpload
        id={`${idPrefix}-instructions`}
        label={t('upload.instructionsLabel')}
        onChange={setInstructions}
        currentUrl={instructionsUrl}
        helperText={t('upload.instructionsHelper')}
      />
    </>
  );
}
