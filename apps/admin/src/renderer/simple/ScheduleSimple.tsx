import type { ComponentProps } from 'react';
import { ScheduleView } from '../ScheduleView';
import './schedule.css';

export function ScheduleSimple(props: ComponentProps<typeof ScheduleView>) {
  return <ScheduleView {...props} />;
}
